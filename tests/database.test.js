const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.DB_FILE = ':memory:';
const { db } = require('../src/db');
const auth = require('../src/auth');
const runs = require('../src/runs');
const scores = require('../src/scores');
const stats = require('../src/stats');

test('players get a default avatar, can pick one at sign up and change it later', async () => {
  const plain = await auth.register('Avatar_Default', 'password123', 'avatar_default@example.com');
  assert.equal(plain.avatar, 'soldier');
  const ninja = await auth.register('Avatar_Ninja', 'password123', 'avatar_ninja@example.com', 'ninja');
  assert.equal(ninja.avatar, 'ninja');
  assert.equal((await auth.login('Avatar_Ninja', 'password123')).avatar, 'ninja');
  assert.equal(auth.setAvatar(ninja.id, 'robot').avatar, 'robot');
  assert.equal(auth.getUser(ninja.id).avatar, 'robot');
});

test('unknown avatars are rejected', async () => {
  await assert.rejects(() => auth.register('Avatar_Bad', 'password123', 'avatar_bad@example.com', 'dragon'), /Unknown avatar/);
  const user = await auth.register('Avatar_Ok', 'password123', 'avatar_ok@example.com');
  assert.throws(() => auth.setAvatar(user.id, '<script>'), /Unknown avatar/);
  assert.throws(() => auth.setAvatar(user.id, 42), /Unknown avatar/);
  assert.equal(auth.getUser(user.id).avatar, 'soldier');
});

test('leaderboard entries include the player avatar', async () => {
  const user = await auth.register('Avatar_Board', 'password123', 'avatar_board@example.com', 'wizard');
  scores.record(user.id, user.username, { ...runs.start(user.id), status: 'won', score: 9999, revivesUsed: 0 });
  const top = scores.list()[0];
  assert.equal(top.username, 'Avatar_Board');
  assert.equal(top.avatar, 'wizard');
  db.prepare('DELETE FROM scores WHERE user_id = ?').run(user.id); // keep the shared test database clean
});

test('player stats summarise runs, wins and puzzles', async () => {
  const user = await auth.register('Stats_User', 'password123', 'stats_user@example.com');
  assert.deepEqual(stats.forUser(user.id), {
    runsPlayed: 0, wins: 0, bestScore: 0, furthestStage: 0, puzzlesAttempted: 0, puzzlesSolved: 0
  });
  runs.start(user.id);
  runs.die(user.id);
  runs.pendingPuzzle(user.id, { question: 'https://www.sanfoh.com/s.png', solution: 4 });
  runs.answer(user.id, 4);
  runs.die(user.id);
  runs.pendingPuzzle(user.id, { question: 'https://www.sanfoh.com/t.png', solution: 4 });
  runs.answer(user.id, 0);
  const result = stats.forUser(user.id);
  assert.equal(result.runsPlayed, 1);
  assert.equal(result.furthestStage, 1);
  assert.equal(result.puzzlesAttempted, 2);
  assert.equal(result.puzzlesSolved, 1);
});

test('registers and logs in users stored in SQLite', async () => {
  const user = await auth.register('Berry_Fan', 'password123', 'berry_fan@example.com');
  const row = db.prepare('SELECT username, password_hash FROM users WHERE id = ?').get(user.id);
  assert.equal(row.username, 'Berry_Fan');
  assert.notEqual(row.password_hash, 'password123'); // only the bcrypt hash is stored
  assert.deepEqual(await auth.login('Berry_Fan', 'password123'), user);
  await assert.rejects(() => auth.login('Berry_Fan', 'wrong-password'), /Incorrect/);
});

test('usernames are unique regardless of letter case', async () => {
  await auth.register('CaseUser', 'password123', 'caseuser@example.com');
  await assert.rejects(() => auth.register('caseuser', 'password123', 'caseuser@example.com'), /already exists/);
});

test('every rescue answer is logged for the run', async () => {
  const user = await auth.register('PuzzleLog', 'password123', 'puzzlelog@example.com');
  const run = runs.start(user.id);
  runs.die(user.id);
  runs.pendingPuzzle(user.id, { question: 'https://www.sanfoh.com/a.png', solution: 3 });
  runs.answer(user.id, 3);
  runs.die(user.id);
  runs.pendingPuzzle(user.id, { question: 'https://www.sanfoh.com/b.png', solution: 6 });
  runs.answer(user.id, 1);
  const attempts = db.prepare('SELECT answer, correct FROM rescue_attempts WHERE run_id = ? ORDER BY id').all(run.id);
  assert.deepEqual(attempts.map(a => ({ ...a })), [{ answer: 3, correct: 1 }, { answer: 1, correct: 0 }]);
});

test('finished runs are kept as history and a new run starts fresh', async () => {
  const user = await auth.register('History', 'password123', 'history@example.com');
  const first = runs.start(user.id);
  runs.forfeit(user.id);
  const second = runs.start(user.id);
  assert.notEqual(first.id, second.id);
  assert.equal(second.revivesUsed, 0);
  const count = db.prepare('SELECT COUNT(*) AS n FROM runs WHERE user_id = ?').get(user.id).n;
  assert.equal(count, 2);
});

test('leaderboard records a won run once, highest score first', async () => {
  const a = await auth.register('Winner_A', 'password123', 'winner_a@example.com');
  const b = await auth.register('Winner_B', 'password123', 'winner_b@example.com');
  const runA = { ...runs.start(a.id), status: 'won', score: 600, revivesUsed: 2 };
  const runB = { ...runs.start(b.id), status: 'won', score: 600, revivesUsed: 0 };
  scores.record(a.id, a.username, runA);
  scores.record(a.id, a.username, runA); // duplicate is ignored
  scores.record(b.id, b.username, runB);
  const board = scores.list();
  assert.deepEqual(board.map(e => [e.username, e.score]), [['Winner_B', 600], ['Winner_A', 540]]);
  assert.throws(() => scores.record(a.id, a.username, { ...runA, status: 'lost' }), /Only completed games/);
});
