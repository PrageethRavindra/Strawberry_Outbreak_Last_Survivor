const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.DB_FILE = ':memory:';
const { db } = require('../src/db');
const auth = require('../src/auth');
const armory = require('../src/armory');
const weapons = require('../src/weapons');

const puzzle = solution => async () => ({ question: `https://www.sanfoh.com/p${solution}-${Math.random()}.png`, solution });
const clearCooldown = id => db.prepare('UPDATE weapon_attempts SET created_at = 0 WHERE user_id = ?').run(id);
const needed = id => weapons.find(id).puzzles;
const weaponOf = (summary, id) => summary.weapons.find(w => w.id === id);

// Solve one puzzle for a weapon and return the answer result.
async function solve(userId, weaponId, answer = 7) {
  await armory.startPurchase(userId, weaponId, puzzle(7));
  return armory.answerPurchase(userId, answer);
}

test('new players own only the free blaster, with no puzzle progress', async () => {
  const user = await auth.register('Armory_New', 'password123', 'armory_new@example.com');
  const summary = armory.summary(user.id);
  assert.equal(summary.coins, undefined); // weapons are not bought with coins
  assert.equal(summary.equipped, 'blaster');
  assert.deepEqual(summary.weapons.filter(w => w.owned).map(w => w.id), ['blaster']);
  assert.ok(summary.weapons.filter(w => !w.owned).every(w => w.solved === 0 && w.puzzles > 0));
  assert.equal(auth.getUser(user.id).weapon, 'blaster');
});

test('weapons need more puzzles the stronger they are', () => {
  assert.deepEqual(weapons.WEAPONS.map(w => w.puzzles), [0, 1, 2, 3, 5]);
});

test('a puzzle is only given for a real, locked weapon', async () => {
  const user = await auth.register('Armory_Checks', 'password123', 'armory_checks@example.com');
  await assert.rejects(() => armory.startPurchase(user.id, 'laser-sword', puzzle(4)), /Unknown weapon/);
  await assert.rejects(() => armory.startPurchase(user.id, 'blaster', puzzle(4)), /already own/);
  const started = await armory.startPurchase(user.id, 'scatter', puzzle(4));
  assert.equal(started.weapon, 'scatter');
  assert.equal(started.solution, undefined); // the solution is never sent to the browser
  assert.equal(armory.summary(user.id).pending.weapon, 'scatter');
});

test('each correct answer counts; the last one unlocks and equips the weapon', async () => {
  const user = await auth.register('Armory_Solver', 'password123', 'armory_solver@example.com');
  const count = needed('plasma');
  for (let i = 1; i < count; i++) {
    const result = await solve(user.id, 'plasma');
    assert.equal(result.correct, true);
    assert.equal(result.unlocked, false);
    assert.equal(result.solved, i);
    assert.equal(weaponOf(result.armory, 'plasma').solved, i);
    assert.equal(result.armory.equipped, 'blaster');
    assert.throws(() => armory.equip(user.id, 'plasma'), /Unlock this weapon/);
  }
  const last = await solve(user.id, 'plasma');
  assert.equal(last.unlocked, true);
  assert.equal(last.solved, count);
  assert.equal(last.armory.equipped, 'plasma');
  assert.ok(weaponOf(last.armory, 'plasma').owned);
  assert.equal(last.armory.pending, null);

  // Progress belongs to one weapon: other locked weapons are still at 0.
  assert.equal(weaponOf(last.armory, 'rail').solved, 0);
  // Owned weapons can be switched freely; a puzzle can only be answered once.
  assert.equal(armory.equip(user.id, 'blaster').equipped, 'blaster');
  assert.equal(armory.equip(user.id, 'plasma').equipped, 'plasma');
  assert.throws(() => armory.answerPurchase(user.id, 7), /expired/);
});

test('a one-puzzle weapon unlocks on the first correct answer', async () => {
  const user = await auth.register('Armory_Quick', 'password123', 'armory_quick@example.com');
  const result = await solve(user.id, 'scatter');
  assert.equal(result.unlocked, true);
  assert.equal(result.armory.equipped, 'scatter');
});

test('a wrong answer keeps progress, adds one more puzzle and starts a cool-down', async () => {
  const user = await auth.register('Armory_Wrong', 'password123', 'armory_wrong@example.com');
  assert.equal(needed('pulse'), 2);
  assert.equal((await solve(user.id, 'pulse')).solved, 1);
  const wrong = await solve(user.id, 'pulse', 5);
  assert.equal(wrong.correct, false);
  assert.equal(wrong.unlocked, false);
  assert.equal(wrong.solved, 1);
  assert.equal(wrong.needed, 3); // 2 + 1 for the wrong answer
  const pulse = weaponOf(wrong.armory, 'pulse');
  assert.deepEqual([pulse.solved, pulse.puzzles, pulse.base, pulse.wrong], [1, 3, 2, 1]);
  assert.equal(weaponOf(wrong.armory, 'rail').puzzles, needed('rail')); // other weapons are not affected
  assert.ok(wrong.armory.cooldown > 0);
  await assert.rejects(() => armory.startPurchase(user.id, 'pulse', puzzle(7)), /cool-down/);

  // 2 correct answers are no longer enough: the third one unlocks it.
  clearCooldown(user.id);
  const second = await solve(user.id, 'pulse');
  assert.deepEqual([second.correct, second.unlocked, second.solved, second.needed], [true, false, 2, 3]);
  const last = await solve(user.id, 'pulse');
  assert.deepEqual([last.unlocked, last.solved, last.needed], [true, 3, 3]);
  assert.equal(last.armory.equipped, 'pulse');
  const attempts = db.prepare('SELECT answer, correct FROM weapon_attempts WHERE user_id = ? ORDER BY id').all(user.id);
  assert.deepEqual(attempts.map(a => ({ ...a })), [
    { answer: 7, correct: 1 }, { answer: 5, correct: 0 }, { answer: 7, correct: 1 }, { answer: 7, correct: 1 }
  ]);
});

test('asking again for the same weapon returns the same puzzle (no skipping hard ones)', async () => {
  const user = await auth.register('Armory_Same', 'password123', 'armory_same@example.com');
  const first = await armory.startPurchase(user.id, 'rail', puzzle(1));
  const again = await armory.startPurchase(user.id, 'rail', puzzle(9));
  assert.equal(again.question, first.question);
  assert.equal(armory.answerPurchase(user.id, 1).correct, true);
});
