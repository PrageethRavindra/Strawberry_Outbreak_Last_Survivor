const { db, transaction } = require('./db');
const weapons = require('./weapons');

// Armory: weapons are unlocked by solving Banana API puzzles. Each weapon needs a set
// number of correct answers (src/weapons.js "puzzles"); every correct answer for a weapon
// counts towards it, and the last one unlocks and equips it. Every wrong answer for a weapon
// adds one more puzzle to its requirement. No coins are involved.
const WRONG_ANSWER_COOLDOWN = 20 * 1000; // after a wrong answer, wait before the next puzzle
const PUZZLE_TTL = 10 * 60 * 1000;       // an unanswered puzzle is replaced after 10 minutes

class ArmoryError extends Error {
  constructor(message, status = 400, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const stmts = {
  user: db.prepare('SELECT weapon FROM users WHERE id = ?'),
  owned: db.prepare('SELECT weapon FROM owned_weapons WHERE user_id = ?'),
  equip: db.prepare('UPDATE users SET weapon = ? WHERE id = ?'),
  unlock: db.prepare('INSERT OR IGNORE INTO owned_weapons (user_id, weapon) VALUES (?, ?)'),
  puzzle: db.prepare('SELECT * FROM weapon_puzzles WHERE user_id = ?'),
  savePuzzle: db.prepare(`INSERT INTO weapon_puzzles (user_id, weapon, question, solution, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET weapon = excluded.weapon, question = excluded.question,
      solution = excluded.solution, created_at = excluded.created_at`),
  dropPuzzle: db.prepare('DELETE FROM weapon_puzzles WHERE user_id = ?'),
  logAttempt: db.prepare(`INSERT INTO weapon_attempts (user_id, weapon, question, solution, answer, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`),
  tally: db.prepare(`SELECT weapon, SUM(correct = 1) AS solved, SUM(correct = 0) AS wrong FROM weapon_attempts
    WHERE user_id = ? GROUP BY weapon`),
  lastWrong: db.prepare(`SELECT created_at FROM weapon_attempts WHERE user_id = ? AND correct = 0
    ORDER BY id DESC LIMIT 1`)
};

function account(userId) {
  const row = stmts.user.get(userId);
  if (!row) throw new ArmoryError('Account not found', 404);
  return row;
}

function ownedSet(userId) {
  const set = new Set(stmts.owned.all(userId).map(row => row.weapon));
  set.add(weapons.DEFAULT_WEAPON);
  return set;
}

// Unlock progress for one locked weapon: correct answers so far, wrong answers, and the
// puzzles now needed (the weapon's base count + 1 for every wrong answer).
function progressFor(weapon, tally) {
  const row = tally[weapon.id] || { solved: 0, wrong: 0 };
  const needed = weapon.puzzles + row.wrong;
  return { solved: Math.min(needed, row.solved), wrong: row.wrong, needed };
}

function tallies(userId) {
  return Object.fromEntries(stmts.tally.all(userId).map(row =>
    [row.weapon, { solved: Number(row.solved), wrong: Number(row.wrong) }]));
}

// Seconds left before the player may request another puzzle (0 = now).
function cooldownLeft(userId, now = Date.now()) {
  const last = stmts.lastWrong.get(userId);
  if (!last) return 0;
  return Math.max(0, Math.ceil((last.created_at + WRONG_ANSWER_COOLDOWN - now) / 1000));
}

// Everything the Armory panel needs. Never includes a puzzle solution.
function summary(userId) {
  const { weapon } = account(userId);
  const owned = ownedSet(userId);
  const tally = tallies(userId);
  const pending = stmts.puzzle.get(userId);
  return {
    equipped: owned.has(weapon) ? weapon : weapons.DEFAULT_WEAPON,
    weapons: weapons.WEAPONS.map(w => {
      if (owned.has(w.id)) return { ...w, owned: true, solved: w.puzzles, wrong: 0 };
      const { solved, wrong, needed } = progressFor(w, tally);
      return { ...w, puzzles: needed, base: w.puzzles, owned: false, solved, wrong };
    }),
    pending: pending && Date.now() - pending.created_at < PUZZLE_TTL ? { weapon: pending.weapon, question: pending.question } : null,
    cooldown: cooldownLeft(userId)
  };
}

function equip(userId, weaponId) {
  if (!weapons.isValid(weaponId)) throw new ArmoryError('Unknown weapon');
  if (!ownedSet(userId).has(weaponId)) throw new ArmoryError('Unlock this weapon in the Armory first', 403);
  stmts.equip.run(weaponId, userId);
  return summary(userId);
}

function checkCanUnlock(userId, weaponId) {
  const weapon = weapons.find(weaponId);
  if (!weapon) throw new ArmoryError('Unknown weapon');
  if (ownedSet(userId).has(weaponId)) throw new ArmoryError('You already own this weapon');
  return weapon;
}

// Get the next Banana puzzle for the weapon being unlocked.
// fetchPuzzle is src/banana.getPuzzle (passed in so tests can supply their own).
async function startPurchase(userId, weaponId, fetchPuzzle) {
  checkCanUnlock(userId, weaponId);
  const wait = cooldownLeft(userId);
  if (wait > 0) throw new ArmoryError(`Wrong answer cool-down: try again in ${wait}s`, 429, wait);

  // Asking again for the same weapon returns the same puzzle, so players cannot skip hard ones.
  const existing = stmts.puzzle.get(userId);
  if (existing && existing.weapon === weaponId && Date.now() - existing.created_at < PUZZLE_TTL) {
    return { weapon: weaponId, question: existing.question };
  }
  const puzzle = await fetchPuzzle();
  stmts.savePuzzle.run(userId, weaponId, puzzle.question, puzzle.solution, Date.now());
  return { weapon: weaponId, question: puzzle.question };
}

// Answer the puzzle. Correct: one more solve for that weapon; reaching the weapon's
// requirement unlocks and equips it. Wrong: the weapon needs one more puzzle, the puzzle is
// discarded and a short cool-down starts.
function answerPurchase(userId, answer) {
  return transaction(() => {
    const pending = stmts.puzzle.get(userId);
    if (!pending || Date.now() - pending.created_at >= PUZZLE_TTL) {
      throw new ArmoryError('This puzzle expired. Open a new one from the Armory.', 410);
    }
    if (!Number.isInteger(answer) || answer < 0 || answer > 9) throw new ArmoryError('Answer must be a digit from 0 to 9');
    const weapon = checkCanUnlock(userId, pending.weapon);
    const correct = answer === pending.solution;
    stmts.dropPuzzle.run(userId);
    stmts.logAttempt.run(userId, weapon.id, pending.question, pending.solution, answer, correct ? 1 : 0, Date.now());
    const { solved, needed } = progressFor(weapon, tallies(userId));
    const unlocked = correct && solved >= needed;
    if (unlocked) {
      stmts.unlock.run(userId, weapon.id);
      stmts.equip.run(weapon.id, userId);
    }
    return { correct, unlocked, weapon: weapon.id, solved, needed, armory: summary(userId) };
  });
}

module.exports = {
  ArmoryError, summary, equip, startPurchase, answerPurchase, cooldownLeft,
  WRONG_ANSWER_COOLDOWN, PUZZLE_TTL
};
