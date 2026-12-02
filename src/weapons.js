// Weapons a player can equip. How they look and fire lives in public/js/weapons.js;
// this list is the server's source of truth for which ids exist and how many
// Banana puzzles must be solved to unlock each one.
const WEAPONS = [
  { id: 'blaster', name: 'Neon Blaster', puzzles: 0 },
  { id: 'scatter', name: 'Scatter Gun', puzzles: 1 },
  { id: 'pulse', name: 'Pulse SMG', puzzles: 2 },
  { id: 'plasma', name: 'Plasma Launcher', puzzles: 3 },
  { id: 'rail', name: 'Rail Lance', puzzles: 5 }
];
const DEFAULT_WEAPON = 'blaster';

const find = id => WEAPONS.find(weapon => weapon.id === id);
const isValid = id => typeof id === 'string' && Boolean(find(id));

module.exports = { WEAPONS, DEFAULT_WEAPON, find, isValid };
