(function () {
  const W = () => window.SurvivalWeapons;

  // One trigger pull of `weapon` toward `angle`: one or more projectiles.
  function volley(player, angle, weaponId) {
    const w = W().get(weaponId);
    const shots = [];
    for (let i = 0; i < w.pellets; i++) {
      const fan = w.pellets > 1 ? (i / (w.pellets - 1) - 0.5) * w.spread : 0;
      const a = angle + fan + (Math.random() - 0.5) * 2 * w.jitter;
      const muzzle = player.radius * 1.3;
      shots.push({
        x: player.x + Math.cos(a) * muzzle,
        y: player.y + Math.sin(a) * muzzle,
        vx: Math.cos(a) * w.speed,
        vy: Math.sin(a) * w.speed,
        radius: w.radius,
        damage: w.damage,
        life: w.life,
        color: w.color,
        splash: w.splash || 0,
        hits: w.pierce ? new Set() : null, // piercing shots remember who they already hit
        weapon: w.id
      });
    }
    return shots;
  }

  // Automatic fire: aim at the closest enemy. Returns [] when there is nothing to shoot.
  function fire(player, enemies, weaponId) {
    if (!enemies.length) return [];
    const target = enemies.reduce((best, current) =>
      Math.hypot(current.x - player.x, current.y - player.y) < Math.hypot(best.x - player.x, best.y - player.y) ? current : best);
    return fireAt(player, target.x, target.y, weaponId);
  }

  // Manual fire: aim at a point chosen by the player (mouse cursor).
  function fireAt(player, x, y, weaponId) {
    if (Math.hypot(x - player.x, y - player.y) < 1) return [];
    return volley(player, Math.atan2(y - player.y, x - player.x), weaponId);
  }

  function update(bullets, dt, width, height) {
    for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt; }
    return bullets.filter(b => b.life > 0 && b.x > -20 && b.y > -20 && b.x < width + 20 && b.y < height + 20);
  }

  function draw(ctx, bullets) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const b of bullets) {
      const speed = Math.hypot(b.vx, b.vy) || 1;
      const tail = b.hits ? 34 : b.splash ? 6 : 12; // rail shots leave a long streak
      ctx.strokeStyle = b.color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = b.radius * 1.6;
      ctx.beginPath();
      ctx.moveTo(b.x - b.vx / speed * tail, b.y - b.vy / speed * tail);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  window.SurvivalProjectiles = { fire, fireAt, update, draw };
})();
