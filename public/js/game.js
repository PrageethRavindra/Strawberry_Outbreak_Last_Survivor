(function () {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const dashBtn = document.getElementById('dashBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const soundBtn = document.getElementById('soundBtn');
  const keys = new Set();
  const pointer = { x: 0, y: 0, inside: false, down: false };
  const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
  let state = null, frame = null, last = 0, callbacks = {};
  const P = window.SurvivalPlayer;
  const E = window.SurvivalEnemies;
  const B = window.SurvivalProjectiles;
  const U = window.SurvivalPowerups;
  const FX = window.SurvivalEffects;
  const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
  const INTRO_SECONDS = 3;
  const FONT = '"Exo 2", "Segoe UI", Arial, sans-serif';
  const DISPLAY = 'Orbitron, "Exo 2", Arial, sans-serif';

  // ---- Keyboard ---------------------------------------------------------
  const isTyping = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);

  window.addEventListener('keydown', e => {
    if (isTyping(e)) return;
    const k = e.key.toLowerCase();
    if (state && !state.paused && (MOVE_KEYS.includes(k) || k === ' ')) e.preventDefault();
    if (state && !e.repeat) {
      if (k === ' ' || k === 'shift') dash();
      else if (k === 'p' || k === 'escape') togglePause();
      else if (k === 'm') toggleMute();
    }
    keys.add(k);
  });
  window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => {
    releaseInput();
    // Auto-pause when the player switches away from the game.
    if (state && !state.paused) togglePause();
  });

  // ---- Mouse (aim + hold to fire) and touch (drag joystick) -------------
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height };
  }

  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (state && state.userPaused) { togglePause(); return; }
    const p = toCanvas(e);
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      Object.assign(pointer, p, { inside: true, down: true });
    } else if (stick.id === null) {
      stick.id = e.pointerId;
      stick.ox = stick.x = p.x;
      stick.oy = stick.y = p.y;
    } else {
      dash(); // second finger taps to dash
    }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    const p = toCanvas(e);
    if (e.pointerId === stick.id) { stick.x = p.x; stick.y = p.y; }
    else if (e.pointerType === 'mouse') Object.assign(pointer, p, { inside: true });
  });
  function releasePointer(e) {
    if (e.pointerId === stick.id) stick.id = null;
    if (e.pointerType === 'mouse') pointer.down = false;
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') pointer.inside = false; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  function releaseInput() {
    keys.clear();
    pointer.down = false;
    stick.id = null;
  }

  function moveVector() {
    let x = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
    let y = Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
    if (stick.id !== null) {
      const dx = stick.x - stick.ox, dy = stick.y - stick.oy, len = Math.hypot(dx, dy);
      if (len > 8) {
        const strength = Math.min(1, len / 50);
        x += dx / len * strength;
        y += dy / len * strength;
      }
    }
    return { x, y };
  }

  // ---- On-screen buttons ------------------------------------------------
  dashBtn.addEventListener('pointerdown', e => { e.preventDefault(); dash(); });
  pauseBtn.addEventListener('click', e => { e.currentTarget.blur(); togglePause(); });
  soundBtn.addEventListener('click', e => { e.currentTarget.blur(); toggleMute(); });

  function updateControls() {
    pauseBtn.textContent = state && state.userPaused ? '▶ Resume (P)' : '⏸ Pause (P)';
    soundBtn.textContent = FX.isMuted() ? '🔇 Sound off (M)' : '🔊 Sound on (M)';
  }
  updateControls();

  // ---- Game lifecycle ---------------------------------------------------
  function start(stageId, handlers = {}) {
    stop();
    const level = window.SurvivalStages.get(stageId);
    if (!level) throw new Error('Unknown stage');
    callbacks = handlers;
    state = { level, player: P.create(400, 240, handlers.avatar, handlers.weapon), enemies: [], bullets: [], powerups: [], elapsed: 0,
      decor: makeDecor(level),
      spawnClock: 0, shootClock: 0, kills: 0, combo: 0, comboTimer: 0, intro: INTRO_SECONDS, goFlash: 0,
      paused: false, userPaused: false, finished: false };
    if (level.bossHp) state.enemies.push(E.spawn(canvas.width, canvas.height, level, true, state.player));
    FX.sound('tick');
    updateControls();
    last = performance.now();
    frame = requestAnimationFrame(loop);
  }

  function pause() {
    if (state) state.paused = true;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function resume() {
    if (!state || state.finished) return;
    state.paused = false;
    state.userPaused = false;
    updateControls();
    last = performance.now();
    if (frame === null) frame = requestAnimationFrame(loop);
  }

  // Player-controlled pause. Ignored while a death/rescue is in progress.
  function togglePause() {
    if (!state || state.finished) return;
    if (state.userPaused) return resume();
    if (state.paused) return;
    pause();
    state.userPaused = true;
    releaseInput();
    updateControls();
    draw();
  }

  function toggleMute() {
    FX.toggleMute();
    updateControls();
    if (state && state.paused) draw();
  }

  function dash() {
    if (!state || state.paused || state.intro > 0) return;
    if (P.dash(state.player)) {
      FX.sound('dash');
      FX.burst(state.player.x, state.player.y, '#22e1ff', 10, 120);
    }
  }

  function revive() {
    if (!state) return;
    state.player.x = canvas.width / 2;
    state.player.y = canvas.height / 2;
    state.player.shield = 3;
    // Give some time back if the failed objective was the countdown.
    state.elapsed = Math.min(state.elapsed, state.level.seconds - 12);
    state.enemies = state.enemies.filter(enemy => enemy.boss);
    state.combo = 0;
    releaseInput();
    FX.float(state.player.x, state.player.y - 30, 'REVIVED!', '#a3ff3c');
    FX.sound('power');
    resume();
  }

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    releaseInput();
    FX.reset();
    state = null;
    updateControls();
  }

  function die(reason) {
    if (!state || state.paused || state.finished) return;
    FX.shake(14);
    FX.burst(state.player.x, state.player.y, '#ff3ea5', 26, 240);
    FX.sound('hurt');
    draw();
    pause();
    if (callbacks.onDeath) callbacks.onDeath(reason);
  }

  function complete() {
    if (!state || state.finished) return;
    state.finished = true;
    pause();
    if (callbacks.onComplete) callbacks.onComplete(state.level.id, state.kills);
  }

  // ---- Gameplay ---------------------------------------------------------
  function onKill(enemy) {
    const s = state;
    s.kills++;
    s.combo = s.comboTimer > 0 ? s.combo + 1 : 1;
    s.comboTimer = 2;
    FX.sound('kill');
    if (enemy.boss) {
      FX.burst(enemy.x, enemy.y, enemy.color, 50, 300);
      FX.shake(16);
      FX.float(enemy.x, enemy.y - 40, 'BOSS DOWN!', '#f0abfc');
    } else {
      FX.burst(enemy.x, enemy.y, enemy.color, 14, 170);
      if (s.combo >= 3) FX.float(enemy.x, enemy.y - 20, `${s.combo}x COMBO!`, '#ffd23f');
    }
    const drop = U.maybeDrop(enemy.x, enemy.y, enemy.boss ? 1 : 0.12);
    if (drop) s.powerups.push(drop);
  }

  function collect(powerup) {
    const info = U.TYPES[powerup.type];
    const player = state.player;
    if (powerup.type === 'shield') player.shield = Math.max(player.shield, info.duration);
    else player.buffs[powerup.type] = info.duration;
    FX.float(player.x, player.y - 30, info.name, info.color);
    FX.burst(powerup.x, powerup.y, info.color, 12, 140);
    FX.sound('power');
  }

  function damage(enemy, amount, color) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.flash = 0.08;
    if (enemy.hp <= 0) onKill(enemy);
    else {
      FX.sound('hit');
      FX.burst(enemy.x, enemy.y, color, 5, 100);
    }
  }

  // Plasma shots burst on impact and hurt every enemy in the blast.
  function explode(bullet) {
    bullet.spent = true;
    FX.ring(bullet.x, bullet.y, bullet.splash, bullet.color);
    FX.burst(bullet.x, bullet.y, bullet.color, 18, 200);
    FX.shake(5);
    FX.sound('boom');
    for (const enemy of state.enemies) {
      if (Math.hypot(enemy.x - bullet.x, enemy.y - bullet.y) <= bullet.splash + enemy.radius) damage(enemy, bullet.damage, bullet.color);
    }
  }

  function update(dt) {
    const s = state, level = s.level;
    FX.update(dt);
    s.goFlash = Math.max(0, s.goFlash - dt);

    if (s.intro > 0) {
      const before = Math.ceil(s.intro);
      s.intro -= dt;
      const after = Math.ceil(s.intro);
      if (after !== before) FX.sound(after > 0 ? 'tick' : 'go');
      if (s.intro <= 0) s.goFlash = 0.7;
      return;
    }

    s.elapsed += dt;
    P.update(s.player, moveVector(), dt, canvas.width, canvas.height);
    s.spawnClock += dt;
    s.shootClock += dt;
    s.comboTimer = Math.max(0, s.comboTimer - dt);
    if (s.comboTimer === 0) s.combo = 0;

    if (s.spawnClock >= level.spawnEvery) {
      s.spawnClock = 0;
      if (s.enemies.length < level.maxEnemies) s.enemies.push(E.spawn(canvas.width, canvas.height, level, false, s.player));
    }

    // Waves: a group of enemies rushes in together from one side.
    s.waveClock = (s.waveClock || 0) + dt;
    if (level.waveEvery && s.waveClock >= level.waveEvery) {
      s.waveClock = 0;
      const leader = E.spawn(canvas.width, canvas.height, level, false, s.player);
      s.enemies.push(leader);
      for (let i = 1; i < level.waveSize; i++) {
        const enemy = E.spawn(canvas.width, canvas.height, level, false, s.player);
        enemy.x = Math.max(10, Math.min(canvas.width - 10, leader.x + (Math.random() - 0.5) * 120));
        enemy.y = Math.max(10, Math.min(canvas.height - 10, leader.y + (Math.random() - 0.5) * 120));
        s.enemies.push(enemy);
      }
      FX.float(canvas.width / 2, 110, '⚠ HORDE INCOMING!', '#ff4d6d');
      FX.sound('tick');
    }
    E.update(s.enemies, s.player, dt);

    // The equipped weapon sets the fire rate. Holding the mouse aims manually and fires faster.
    const weapon = window.SurvivalWeapons.get(s.player.weapon);
    const manual = pointer.down;
    if (manual) s.player.aim = Math.atan2(pointer.y - s.player.y, pointer.x - s.player.x);
    const interval = (manual ? weapon.manual : weapon.auto) * (s.player.buffs.rapid > 0 ? 0.55 : 1);
    if (s.shootClock >= interval) {
      const shots = manual ? B.fireAt(s.player, pointer.x, pointer.y, weapon.id) : B.fire(s.player, s.enemies, weapon.id);
      if (shots.length) {
        s.shootClock = 0;
        s.player.aim = Math.atan2(shots[0].vy, shots[0].vx);
        s.bullets.push(...shots);
        FX.sound(weapon.id === 'rail' || weapon.id === 'plasma' ? 'heavy' : 'shoot');
      }
    }
    s.bullets = B.update(s.bullets, dt, canvas.width, canvas.height);

    for (const bullet of s.bullets) {
      if (bullet.spent) continue;
      for (const enemy of s.enemies) {
        if (enemy.hp <= 0 || !P.touching(bullet, enemy) || (bullet.hits && bullet.hits.has(enemy))) continue;
        if (bullet.splash) { explode(bullet); break; }
        damage(enemy, bullet.damage, bullet.color);
        if (bullet.hits) bullet.hits.add(enemy); // piercing: keep flying through the line
        else { bullet.spent = true; break; }
      }
    }
    s.bullets = s.bullets.filter(b => !b.spent);
    s.enemies = s.enemies.filter(e => e.hp > 0);

    s.powerups = U.update(s.powerups, dt).filter(p => {
      if (!P.touching(p, s.player)) return true;
      collect(p);
      return false;
    });

    // Slightly forgiving hitbox: enemies must overlap the player a little to count as a catch.
    const caught = enemy => Math.hypot(s.player.x - enemy.x, s.player.y - enemy.y) < (s.player.radius + enemy.radius) * 0.85;
    if (s.player.shield <= 0 && s.enemies.some(caught)) {
      die('An enemy caught you');
      return;
    }
    if (s.elapsed >= level.seconds) {
      const bossAlive = s.enemies.some(e => e.boss);
      if (s.kills >= level.goalKills && !bossAlive) complete();
      else die('Time is up or the objective was not completed');
    }
  }

  // ---- Rendering --------------------------------------------------------
  function drawBar(x, y, w, h, fraction, color) {
    ctx.fillStyle = '#ffffff14';
    ctx.fillRect(x, y, w, h);
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * Math.max(0, Math.min(1, fraction)), h);
    ctx.restore();
  }

  function glowText(text, x, y, color, font, blur = 10) {
    ctx.save();
    ctx.font = font;
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function bigText(text, color = '#ffffff') {
    ctx.textAlign = 'center';
    glowText(text, canvas.width / 2, canvas.height / 2 + 24, color, `900 76px ${DISPLAY}`, 28);
  }

  // Random neon floor lights for this stage's arena.
  function makeDecor(level) {
    return Array.from({ length: 7 }, (_, i) => ({
      x: 60 + Math.random() * (canvas.width - 120),
      y: 70 + Math.random() * (canvas.height - 140),
      r: 50 + Math.random() * 90,
      color: level.glow[i % level.glow.length]
    }));
  }

  function drawArena(s) {
    const W = canvas.width, H = canvas.height, level = s.level;
    ctx.fillStyle = level.background;
    ctx.fillRect(-20, -20, W + 40, H + 40);
    for (const d of s.decor) {
      const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r);
      g.addColorStop(0, d.color + '2a');
      g.addColorStop(1, d.color + '00');
      ctx.fillStyle = g;
      ctx.fillRect(d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
    }
    ctx.strokeStyle = level.grid + '1c';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    // Vignette
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.7);
    v.addColorStop(0, '#00000000');
    v.addColorStop(1, '#000000aa');
    ctx.fillStyle = v;
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }

  function drawHud(s) {
    const W = canvas.width, H = canvas.height, level = s.level;
    const remaining = Math.max(0, Math.ceil(level.seconds - s.elapsed));
    const danger = remaining <= 10;

    // Top strip: stage + objective
    ctx.fillStyle = '#05061099';
    ctx.fillRect(0, 0, W, 56);
    ctx.textAlign = 'left';
    glowText(`STAGE ${level.id} · ${level.name.toUpperCase()}`, 14, 24, level.grid, `700 15px ${DISPLAY}`, 8);
    ctx.font = `600 14px ${FONT}`;
    if (level.goalKills) {
      const done = s.kills >= level.goalKills;
      ctx.fillStyle = done ? '#a3ff3c' : '#d7dcff';
      ctx.fillText(`Defeat ${level.goalKills} zombies (${Math.min(s.kills, level.goalKills)}/${level.goalKills})${done ? ' ✔' : ''}  ·  Kills ${s.kills}`, 14, 45);
    } else if (level.bossHp) {
      const boss = s.enemies.find(e => e.boss);
      ctx.fillStyle = boss ? '#d7dcff' : '#a3ff3c';
      ctx.fillText(boss ? `Destroy the mutant boss and survive  ·  Kills ${s.kills}` : 'Boss destroyed ✔ — survive until extraction!', 14, 45);
      if (boss) {
        ctx.textAlign = 'center';
        glowText('MUTANT BOSS', W / 2, 76, '#f0abfc', `700 12px ${DISPLAY}`);
        drawBar(W / 2 - 150, 82, 300, 8, boss.hp / boss.maxHp, '#e879f9');
      }
    } else {
      ctx.fillStyle = '#d7dcff';
      ctx.fillText(`Survive the horde until the timer ends  ·  Kills ${s.kills}`, 14, 45);
    }

    // Top-right: timer
    ctx.textAlign = 'right';
    glowText(`${remaining}s`, W - 14, 30, danger ? '#ff4d6d' : '#ffffff', `800 24px ${DISPLAY}`, danger ? 14 : 6);
    drawBar(W - 164, 40, 150, 4, 1 - s.elapsed / level.seconds, danger ? '#ff4d6d' : level.grid);

    // Combo
    if (s.combo >= 2) {
      ctx.textAlign = 'right';
      glowText(`${s.combo}x COMBO`, W - 14, 80, '#ffd23f', `800 18px ${DISPLAY}`);
      drawBar(W - 114, 86, 100, 3, s.comboTimer / 2, '#ffd23f');
    }

    // Bottom-left: dash + active power-ups; bottom-right: weapon
    const p = s.player;
    ctx.textAlign = 'left';
    ctx.font = `700 12px ${DISPLAY}`;
    ctx.fillStyle = p.dashCooldown > 0 ? '#7c84ad' : '#22e1ff';
    ctx.fillText(p.dashCooldown > 0 ? 'DASH' : 'DASH READY', 14, H - 28);
    drawBar(14, H - 22, 120, 6, 1 - p.dashCooldown / P.DASH_COOLDOWN, '#22e1ff');

    let bx = 150;
    ctx.font = `700 13px ${FONT}`;
    const active = [['rapid', p.buffs.rapid], ['speed', p.buffs.speed], ['shield', p.shield > 0.5 ? p.shield : 0]];
    for (const [type, time] of active) {
      if (time <= 0) continue;
      const info = U.TYPES[type];
      ctx.fillStyle = info.color;
      ctx.fillText(`${info.icon} ${info.name.replace('!', '')} ${time.toFixed(1)}s`, bx, H - 18);
      bx += 150;
    }

    const weapon = window.SurvivalWeapons.get(p.weapon);
    ctx.textAlign = 'right';
    glowText(weapon.name.toUpperCase(), W - 14, H - 16, weapon.color, `700 13px ${DISPLAY}`, 8);
  }

  function drawStick() {
    ctx.strokeStyle = '#ffffff55';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(stick.ox, stick.oy, 50, 0, Math.PI * 2);
    ctx.stroke();
    const dx = stick.x - stick.ox, dy = stick.y - stick.oy, len = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, 50 / len);
    ctx.fillStyle = '#ffffff88';
    ctx.beginPath();
    ctx.arc(stick.ox + dx * k, stick.oy + dy * k, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1;
  }

  function drawAimLine(s) {
    ctx.strokeStyle = window.SurvivalWeapons.get(s.player.weapon).color + '66';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(s.player.x, s.player.y);
    ctx.lineTo(pointer.x, pointer.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function draw() {
    if (!state) return;
    const s = state, W = canvas.width, H = canvas.height;

    ctx.save();
    FX.applyShake(ctx);
    drawArena(s);
    U.draw(ctx, s.powerups, s.elapsed);
    if (pointer.down && !s.paused) drawAimLine(s);
    E.draw(ctx, s.enemies, s.player);
    B.draw(ctx, s.bullets);
    P.draw(ctx, s.player);
    FX.draw(ctx);
    ctx.restore();

    drawHud(s);
    if (stick.id !== null) drawStick();

    if (s.intro > 0) bigText(String(Math.ceil(s.intro)));
    else if (s.goFlash > 0) bigText('GO!', '#a3ff3c');

    if (s.userPaused) {
      ctx.fillStyle = '#05061acc';
      ctx.fillRect(0, 0, W, H);
      bigText('PAUSED', '#22e1ff');
      ctx.font = `600 18px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Press P / Esc or click the game to resume', W / 2, H / 2 + 60);
      ctx.font = `14px ${FONT}`;
      ctx.fillStyle = '#9aa3cf';
      ctx.fillText('Move: WASD / arrows / drag  ·  Aim + hold mouse: manual fire  ·  Dash: Space / Shift  ·  Sound: M', W / 2, H / 2 + 92);
    }
  }

  function loop(now) {
    frame = null;
    if (!state || state.paused) return;
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    update(dt);
    draw();
    if (state && !state.paused) frame = requestAnimationFrame(loop);
  }

  window.SurvivalGame = { start, stop, pause, resume, revive, dash, togglePause, getState: () => state };
})();
