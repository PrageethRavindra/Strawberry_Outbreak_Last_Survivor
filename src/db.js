const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// SQLite database (built into Node.js 22.5+). Location can be overridden with DB_FILE or DATA_DIR.
// On Vercel the app folder (/var/task) is read-only; /tmp is the only writable place (and it is temporary).
const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/data' : path.join(__dirname, '..', 'data'));
const DB_FILE = process.env.DB_FILE || defaultDbFile();

// The game used to be called "Strawberry Outbreak" and kept its data in strawberry.db.
// Move that file (and its WAL side files) to the new name once, so existing accounts are kept.
function defaultDbFile() {
  const file = path.join(DATA_DIR, 'neon-outbreak.db');
  const legacy = path.join(DATA_DIR, 'strawberry.db');
  if (fs.existsSync(file) || !fs.existsSync(legacy)) return file;
  try {
    fs.renameSync(legacy, file);
  } catch {
    return legacy; // still in use (e.g. an old server is running): keep using it this time
  }
  for (const suffix of ['-wal', '-shm']) {
    try { if (fs.existsSync(legacy + suffix)) fs.renameSync(legacy + suffix, file + suffix); }
    catch { fs.renameSync(file, legacy); return legacy; }
  }
  return file;
}

if (DB_FILE !== ':memory:') fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    avatar        TEXT NOT NULL DEFAULT 'soldier',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS runs (
    id               TEXT PRIMARY KEY,
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stage            INTEGER NOT NULL CHECK (stage BETWEEN 1 AND 3),
    status           TEXT NOT NULL CHECK (status IN ('playing', 'awaiting_rescue', 'won', 'lost')),
    revives_used     INTEGER NOT NULL DEFAULT 0 CHECK (revives_used BETWEEN 0 AND 3),
    puzzle_question  TEXT,
    puzzle_solution  INTEGER CHECK (puzzle_solution BETWEEN 0 AND 9),
    stage_started_at INTEGER NOT NULL,
    score            INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, created_at);

  CREATE TABLE IF NOT EXISTS rescue_attempts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id     TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    question   TEXT NOT NULL,
    solution   INTEGER NOT NULL,
    answer     INTEGER NOT NULL,
    correct    INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS scores (
    run_id       TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username     TEXT NOT NULL,
    score        INTEGER NOT NULL,
    revives_used INTEGER NOT NULL,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scores_score ON scores(score DESC);
`);

// Upgrade older databases (avatar, email, weapon and google_id columns), plus the newer tables.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
if (!userColumns.includes('avatar')) db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT 'soldier'");
if (!userColumns.includes('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
if (!userColumns.includes('email_verified')) db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
if (!userColumns.includes('weapon')) db.exec("ALTER TABLE users ADD COLUMN weapon TEXT NOT NULL DEFAULT 'blaster'");
if (!userColumns.includes('google_id')) db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email COLLATE NOCASE);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_id);

  CREATE TABLE IF NOT EXISTS verification_codes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email      TEXT NOT NULL,
    purpose    TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'add-email')),
    code_hash  TEXT NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_codes_user ON verification_codes(user_id, created_at);

  -- Armory: weapons a player bought (the free starter weapon is not stored here).
  CREATE TABLE IF NOT EXISTS owned_weapons (
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    weapon      TEXT NOT NULL,
    unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, weapon)
  );
  -- The Banana puzzle a player must solve to finish buying a weapon (one at a time).
  CREATE TABLE IF NOT EXISTS weapon_puzzles (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    weapon     TEXT NOT NULL,
    question   TEXT NOT NULL,
    solution   INTEGER NOT NULL CHECK (solution BETWEEN 0 AND 9),
    created_at INTEGER NOT NULL
  );
  -- Every answer given to a weapon puzzle.
  CREATE TABLE IF NOT EXISTS weapon_attempts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    weapon     TEXT NOT NULL,
    question   TEXT NOT NULL,
    solution   INTEGER NOT NULL,
    answer     INTEGER NOT NULL,
    correct    INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_weapon_attempts_user ON weapon_attempts(user_id, created_at);
`);

// Runs fn inside a transaction; rolls back if it throws.
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// One-time import of data saved by the earlier JSON-file storage.
function migrateJsonFiles() {
  const readJson = name => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); }
    catch { return null; }
  };
  if (DB_FILE === ':memory:') return; // throwaway databases (tests) start empty
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  const users = readJson('users.json');
  if (!Array.isArray(users) || users.length === 0) return;
  const runs = readJson('runs.json') || {};
  const scores = readJson('scores.json') || [];

  transaction(() => {
    const addUser = db.prepare('INSERT OR IGNORE INTO users (id, username, password_hash) VALUES (?, ?, ?)');
    for (const u of users) addUser.run(u.id, u.username, u.passwordHash);

    const addRun = db.prepare(`INSERT OR IGNORE INTO runs (id, user_id, stage, status, revives_used, puzzle_question,
      puzzle_solution, stage_started_at, score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [userId, r] of Object.entries(runs)) {
      if (!r || !users.some(u => u.id === userId)) continue;
      addRun.run(r.id, userId, r.stage, r.status, r.revivesUsed, r.pendingPuzzle ? r.pendingPuzzle.question : null,
        r.pendingPuzzle ? r.pendingPuzzle.solution : null, r.stageStartedAt, r.score || 0);
    }

    const addScore = db.prepare(`INSERT OR IGNORE INTO scores (run_id, user_id, username, score, revives_used, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`);
    for (const s of scores) {
      if (users.some(u => u.id === s.userId)) addScore.run(s.runId, s.userId, s.username, s.score, s.revivesUsed, s.createdAt);
    }
  });
  console.log(`Imported ${users.length} users from the old JSON files into SQLite.`);
}
migrateJsonFiles();

module.exports = { db, transaction, DB_FILE };
