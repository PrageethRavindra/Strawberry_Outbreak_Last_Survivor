(function () {
  const SAFE_DISTANCE = 150;

  // Never spawn right next to the player, so deaths are never unavoidable.
  function spawn(width, height, stage, boss = false, player = null) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const enemy = spawnAtEdge(width, height, stage, boss);
      if (!player || Math.hypot(enemy.x - player.x, enemy.y - player.y) >= SAFE_DISTANCE) return enemy;
    }
    // Fallback: the edge point opposite the player.
    const enemy = spawnAtEdge(width, height, stage, boss);
    enemy.x = player.x < width / 2 ? width - 15 : 15;
    enemy.y = player.y < height / 2 ? height - 15 : 15;
    return enemy;
  }

  function spawnAtEdge(width, height, stage, boss) {
    const side = Math.floor(Math.random() * 4);

    const x = side === 0
      ? 15
      : side === 1
        ? width - 15
        : Math.random() * width;

    const y = side === 2
      ? 15
      : side === 3
        ? height - 15
        : Math.random() * height;

    if (boss) {
      return {
        x,
        y,
        radius: 34,
        speed: stage.enemySpeed * 0.55,
        hp: stage.bossHp,
        maxHp: stage.bossHp,
        boss: true,
        color: '#e879f9',
        flash: 0,
        t: 0
      };
    }

    // Enemy variants: fast "runners" and tough "tanks" make later stages harder.
    const roll = Math.random();
    const runnerChance = stage.runnerChance || 0;
    const tankChance = stage.tankChance || 0;
    let kind = 'normal';
    if (roll < runnerChance) kind = 'runner';
    else if (roll < runnerChance + tankChance) kind = 'tank';

    const variants = {
      normal: { radius: 13, speed: 1, hp: 1, color: '#a3ff3c' },
      runner: { radius: 10, speed: 1.6, hp: 1, color: '#ff4d6d' },
      tank: { radius: 18, speed: 0.75, hp: 3, color: '#38bdf8' }
    };
    const v = variants[kind];

    return {
      x,
      y,
      kind,
      color: v.color,
      radius: v.radius,
      speed: stage.enemySpeed * v.speed * (0.9 + Math.random() * 0.2),
      hp: v.hp,
      maxHp: v.hp,
      boss: false,
      flash: 0,
      t: Math.random() * 10 // animation clock, offset so the horde does not move in sync
    };
  }

  function update(enemies, player, dt) {
    for (const enemy of enemies) {
      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;

      const distance = Math.hypot(dx, dy) || 1;

      enemy.x += dx / distance * enemy.speed * dt;
      enemy.y += dy / distance * enemy.speed * dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.t += dt;
    }
  }

  // Skin colours for each kind of neon zombie; `color` (from spawn) is the glowing outline.
  const SKIN = { normal: '#24401c', runner: '#4a1426', tank: '#1c2a3d', boss: '#3a1150' };

  function draw(ctx, enemies, player) {
    for (const enemy of enemies) {
      const x = enemy.x, r = enemy.radius;
      const wobble = Math.sin(enemy.t * (enemy.kind === 'runner' ? 16 : 8)) * r * 0.08;
      const y = enemy.y + wobble;
      const angle = player ? Math.atan2(player.y - enemy.y, player.x - enemy.x) : 0;
      const glow = enemy.color;
      const kind = enemy.boss ? 'boss' : enemy.kind;

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, .35)';
      ctx.beginPath();
      ctx.ellipse(x, enemy.y + r * 0.95, r * 0.9, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();

      // Arms reaching for the player (neon outlined so they read on the dark floor)
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const reach = r * (1.35 + Math.sin(enemy.t * 6 + side) * 0.14);
        const sx = x + Math.cos(angle + side * 0.95) * r * 0.75, sy = y + Math.sin(angle + side * 0.95) * r * 0.75;
        const hx = x + Math.cos(angle + side * 0.42) * reach, hy = y + Math.sin(angle + side * 0.42) * reach;
        ctx.strokeStyle = glow;
        ctx.lineWidth = r * 0.42;
        ctx.globalAlpha = 0.85;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.strokeStyle = SKIN[kind];
        ctx.lineWidth = r * 0.24;
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hx, hy); ctx.stroke();
      }

      // Body with neon outline glow
      ctx.save();
      ctx.shadowColor = glow;
      ctx.shadowBlur = enemy.boss ? 24 : 12;
      ctx.fillStyle = enemy.flash > 0 ? '#ffffff' : SKIN[kind];
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = enemy.boss ? 4 : 2.5;
      ctx.strokeStyle = glow;
      ctx.stroke();
      ctx.restore();

      // Tanks wear armour plates, the boss has horns
      if (kind === 'tank') {
        ctx.strokeStyle = '#7dd3fc88';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, r * 0.72, angle + 2.2, angle + 4.1); ctx.stroke();
      }
      if (enemy.boss) {
        ctx.fillStyle = glow;
        for (const side of [-1, 1]) {
          const a = angle + side * 1.15;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a - 0.22) * r * 0.9, y + Math.sin(a - 0.22) * r * 0.9);
          ctx.lineTo(x + Math.cos(a) * r * 1.55, y + Math.sin(a) * r * 1.55);
          ctx.lineTo(x + Math.cos(a + 0.22) * r * 0.9, y + Math.sin(a + 0.22) * r * 0.9);
          ctx.fill();
        }
      }

      // Glowing eyes that track the player
      const eyeOffset = r * 0.38, eyeSize = Math.max(1.6, r * 0.17);
      ctx.save();
      ctx.shadowColor = enemy.boss ? '#ff3ea5' : '#fff36b';
      ctx.shadowBlur = 8;
      ctx.fillStyle = enemy.boss ? '#ff7cc6' : '#fff36b';
      for (const side of [-1, 1]) {
        const ex = x + Math.cos(angle) * eyeOffset + Math.cos(angle + Math.PI / 2) * side * eyeOffset * 0.75;
        const ey = y + Math.sin(angle) * eyeOffset + Math.sin(angle + Math.PI / 2) * side * eyeOffset * 0.75;
        ctx.beginPath(); ctx.arc(ex, ey, eyeSize, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      // Jagged mouth
      ctx.strokeStyle = '#0b0614';
      ctx.lineWidth = Math.max(1.2, r * 0.1);
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        const a = angle + i * 0.2;
        const d = r * (i % 2 === 0 ? 0.72 : 0.6);
        const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        if (i === -2) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();

      if (enemy.boss || enemy.maxHp > 1) {
        const w = r * 2;
        ctx.fillStyle = '#00000099';
        ctx.fillRect(x - w / 2, enemy.y - r - 16, w, 5);
        ctx.fillStyle = glow;
        ctx.fillRect(x - w / 2, enemy.y - r - 16, w * Math.max(0, enemy.hp / enemy.maxHp), 5);
      }
    }
    ctx.lineWidth = 1;
  }

  window.SurvivalEnemies = {
    spawn,
    update,
    draw
  };
})();
