(function () {
  // Weapons: how each one fires and how it is drawn in the survivor's hands.
  // Ids and puzzle counts must match src/weapons.js (the server decides what a player owns).
  //   auto / manual: seconds between shots (auto-fire / holding the mouse)
  //   pellets + spread: shots per trigger pull and the fan angle; jitter: random inaccuracy
  //   pierce: passes through every enemy; splash: explosion radius on impact
  const LIST = [
    {
      id: 'blaster', name: 'Neon Blaster', puzzles: 0, tagline: 'Reliable starter sidearm', color: '#22e1ff',
      auto: 0.33, manual: 0.18, damage: 1, speed: 520, life: 1.6, radius: 4, pellets: 1, spread: 0, jitter: 0.02,
      look: { body: 1.0, height: 0.36, barrel: 0.5, accent: '#22e1ff' }
    },
    {
      id: 'scatter', name: 'Scatter Gun', puzzles: 1, tagline: '5 pellets — shreds anything up close', color: '#ff9f1c',
      auto: 0.62, manual: 0.46, damage: 1, speed: 500, life: 0.42, radius: 3.5, pellets: 5, spread: 0.55, jitter: 0.05,
      look: { body: 1.05, height: 0.48, barrel: 0.55, accent: '#ff9f1c', double: true }
    },
    {
      id: 'pulse', name: 'Pulse SMG', puzzles: 2, tagline: 'A storm of fast pulses', color: '#a3ff3c',
      auto: 0.15, manual: 0.09, damage: 1, speed: 640, life: 1.1, radius: 3, pellets: 1, spread: 0, jitter: 0.12,
      look: { body: 1.1, height: 0.34, barrel: 0.7, accent: '#a3ff3c', magazine: true }
    },
    {
      id: 'plasma', name: 'Plasma Launcher', puzzles: 3, tagline: 'Explodes and splashes the horde', color: '#b86bff',
      auto: 0.6, manual: 0.44, damage: 2, speed: 380, life: 1.6, radius: 7, pellets: 1, spread: 0, jitter: 0.02, splash: 64,
      look: { body: 1.15, height: 0.56, barrel: 0.45, accent: '#b86bff', orb: true }
    },
    {
      id: 'rail', name: 'Rail Lance', puzzles: 5, tagline: 'Pierces every zombie in a line', color: '#ff3ea5',
      auto: 0.75, manual: 0.55, damage: 3, speed: 1150, life: 0.9, radius: 4, pellets: 1, spread: 0, jitter: 0, pierce: true,
      look: { body: 1.45, height: 0.3, barrel: 0.9, accent: '#ff3ea5', rails: true }
    }
  ];
  const DEFAULT = 'blaster';
  const byId = Object.fromEntries(LIST.map(w => [w.id, w]));
  const get = id => byId[id] || byId[DEFAULT];

  // 0..1 ratings used for the stat bars in the Armory.
  function ratings(id) {
    const w = get(id);
    return {
      damage: Math.min(1, (w.damage * w.pellets * (w.splash ? 1.8 : 1) * (w.pierce ? 1.6 : 1)) / 5),
      rate: Math.min(1, 0.09 / w.manual),
      range: Math.min(1, (w.speed * w.life) / 1050)
    };
  }

  // Draws the weapon held at (x, y), pointing along `angle`. r is the survivor's head radius.
  function draw(ctx, id, x, y, r, angle = 0) {
    const w = get(id), L = w.look;
    const len = r * L.body, h = r * L.height, barrel = r * L.barrel;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    // Keep the weapon upright when aiming to the left.
    if (Math.cos(angle) < 0) ctx.scale(1, -1);
    ctx.lineJoin = 'round';

    // Grip
    ctx.fillStyle = '#1e2240';
    ctx.beginPath();
    ctx.moveTo(-len * 0.15, h * 0.3);
    ctx.lineTo(len * 0.08, h * 0.3);
    ctx.lineTo(-len * 0.02, h * 1.25);
    ctx.lineTo(-len * 0.3, h * 1.15);
    ctx.closePath();
    ctx.fill();
    if (L.magazine) { ctx.fillStyle = '#2b3160'; ctx.fillRect(len * 0.22, h * 0.35, len * 0.16, h * 1.15); }

    // Barrel(s)
    ctx.fillStyle = '#3a4170';
    if (L.double) {
      ctx.fillRect(len * 0.5, -h * 0.42, barrel, h * 0.34);
      ctx.fillRect(len * 0.5, h * 0.05, barrel, h * 0.34);
    } else if (L.rails) {
      ctx.fillRect(len * 0.5, -h * 0.5, barrel, h * 0.22);
      ctx.fillRect(len * 0.5, h * 0.28, barrel, h * 0.22);
    } else {
      ctx.fillRect(len * 0.5, -h * 0.2, barrel, h * 0.4);
    }

    // Body with a neon stripe
    ctx.fillStyle = '#262b52';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-len * 0.35, -h * 0.5, len * 0.95, h, h * 0.3);
    else ctx.rect(-len * 0.35, -h * 0.5, len * 0.95, h);
    ctx.fill();
    ctx.shadowColor = L.accent;
    ctx.shadowBlur = r * 0.6;
    ctx.fillStyle = L.accent;
    ctx.fillRect(-len * 0.22, -h * 0.12, len * 0.62, h * 0.18);
    if (L.orb) { ctx.beginPath(); ctx.arc(len * 0.25, 0, h * 0.38, 0, Math.PI * 2); ctx.fill(); }
    if (L.rails) ctx.fillRect(len * 0.5, -h * 0.1, barrel * 0.95, h * 0.2);
    // Glowing muzzle
    ctx.beginPath();
    ctx.arc(len * 0.5 + barrel, 0, Math.max(1.2, h * 0.16), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // A crisp <canvas> picture of the weapon alone (for the Armory).
  function canvas(id, width, height = Math.round(width * 0.6)) {
    const ratio = window.devicePixelRatio || 1;
    const el = document.createElement('canvas');
    el.width = Math.round(width * ratio);
    el.height = Math.round(height * ratio);
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.className = 'weapon-canvas';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', get(id).name);
    const ctx = el.getContext('2d');
    ctx.scale(ratio, ratio);
    const r = width / (get(id).look.body + get(id).look.barrel + 0.6);
    draw(ctx, id, width * 0.5 - r * (get(id).look.body + get(id).look.barrel) * 0.22, height * 0.42, r, 0);
    return el;
  }

  window.SurvivalWeapons = { list: LIST, DEFAULT, get, ratings, draw, canvas };
})();
