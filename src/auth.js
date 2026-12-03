const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const avatars = require('./avatars');
const { normalizeEmail } = require('./verification');

const findByName = db.prepare('SELECT id, username, password_hash, avatar, email, email_verified FROM users WHERE username = ?');
const findById = db.prepare('SELECT id, username, avatar, weapon FROM users WHERE id = ?');
const findByEmail = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE');
const insertUser = db.prepare('INSERT INTO users (id, username, password_hash, avatar, email, email_verified) VALUES (?, ?, ?, ?, ?, 0)');
const setVerifiedEmail = db.prepare('UPDATE users SET email = ?, email_verified = 1 WHERE id = ?');
const updateAvatar = db.prepare('UPDATE users SET avatar = ? WHERE id = ?');

const publicUser = row => ({ id: row.id, username: row.username, avatar: row.avatar, weapon: row.weapon });

function emailTaken(email, exceptUserId) {
  const row = findByEmail.get(email);
  return Boolean(row && row.id !== exceptUserId);
}

// Step 1 of sign up: creates the account with an unverified email.
async function register(username, password, email, avatar = avatars.DEFAULT_AVATAR) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,20}$/.test(username))
    throw new Error('Username must be 3–20 letters, numbers or underscores');
  if (typeof password !== 'string' || password.length < 8 || password.length > 72)
    throw new Error('Password must contain 8–72 characters');
  if (avatar === undefined || avatar === null) avatar = avatars.DEFAULT_AVATAR;
  if (!avatars.isValid(avatar)) throw new Error('Unknown avatar');
  const address = normalizeEmail(email);
  // The username column is COLLATE NOCASE, so this check is case-insensitive.
  if (findByName.get(username)) throw new Error('Username already exists');
  if (emailTaken(address)) throw new Error('This email is already used by another account');
  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    insertUser.run(id, username, passwordHash, avatar, address);
  } catch (error) {
    // Another request registered the same name or email while the password was hashing.
    if (String(error.message).includes('UNIQUE')) throw new Error('Username or email already exists');
    throw error;
  }
  return { id, username, avatar, email: address, emailVerified: false };
}

// Step 1 of log in: checks the password. The caller then emails a code (step 2).
async function login(username, password) {
  const user = typeof username === 'string' ? findByName.get(username) : undefined;
  if (!user || typeof password !== 'string' || !(await bcrypt.compare(password, user.password_hash)))
    throw new Error('Incorrect username or password');
  return { id: user.id, username: user.username, avatar: user.avatar, email: user.email, emailVerified: user.email_verified === 1 };
}

function getUser(id) {
  const row = findById.get(id);
  return row ? publicUser(row) : null;
}

// Called after the emailed code was entered correctly.
function markEmailVerified(id, email) {
  if (emailTaken(email, id)) throw new Error('This email is already used by another account');
  setVerifiedEmail.run(email, id);
  return getUser(id);
}

// ---- Sign in with Google ----------------------------------------------------
// profile comes from src/google.js, i.e. from an ID token that was verified with Google
// and whose email Google has verified.
const findByGoogleId = db.prepare('SELECT id FROM users WHERE google_id = ?');
const findAccountByEmail = db.prepare('SELECT id, google_id FROM users WHERE email = ? COLLATE NOCASE');
const linkGoogle = db.prepare('UPDATE users SET google_id = ?, email_verified = 1 WHERE id = ?');
const insertGoogleUser = db.prepare(`INSERT INTO users (id, username, password_hash, avatar, email, email_verified, google_id)
  VALUES (?, ?, ?, ?, ?, 1, ?)`);

// "Jane O'Neil" -> "Jane_O_Neil". Falls back to the email name, then to "survivor".
function usernameBase(profile) {
  const clean = text => String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 15).replace(/_+$/, '');
  for (const candidate of [profile.name, profile.givenName, profile.email.split('@')[0]]) {
    const name = clean(candidate);
    if (name.length >= 3) return name;
  }
  return 'survivor';
}

function freeUsername(profile) {
  const base = usernameBase(profile);
  if (!findByName.get(base)) return base;
  for (let i = 0; i < 50; i++) {
    const name = `${base}_${crypto.randomInt(10, i < 20 ? 1000 : 100000)}`;
    if (!findByName.get(name)) return name;
  }
  throw new Error('Could not pick a player name. Please try again.');
}

// Logs in the account linked to this Google account. Otherwise it links the account that already
// uses the same email address (Google has proved the player owns that email), or creates a new one.
// Returns { user, created }.
async function googleSignIn(profile, avatar) {
  const linked = findByGoogleId.get(profile.googleId);
  if (linked) return { user: getUser(linked.id), created: false };

  const email = normalizeEmail(profile.email);
  const existing = findAccountByEmail.get(email);
  if (existing) {
    if (existing.google_id && existing.google_id !== profile.googleId) {
      throw Object.assign(new Error('This email belongs to an account linked to a different Google account.'), { status: 409 });
    }
    linkGoogle.run(profile.googleId, existing.id);
    return { user: getUser(existing.id), created: false, linked: true };
  }

  if (!avatars.isValid(avatar)) avatar = avatars.DEFAULT_AVATAR;
  // Google accounts have no password: store the hash of a long random secret nobody knows,
  // so the username + password login can never succeed for them.
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('base64'), 10);
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = crypto.randomUUID();
    try {
      insertGoogleUser.run(id, freeUsername(profile), passwordHash, avatar, email, profile.googleId);
      return { user: getUser(id), created: true };
    } catch (error) {
      if (!String(error.message).includes('UNIQUE')) throw error;
      // Another request took the same name, email or Google account meanwhile: try again from the top.
      const again = findByGoogleId.get(profile.googleId);
      if (again) return { user: getUser(again.id), created: false };
      if (findAccountByEmail.get(email)) return googleSignIn(profile, avatar);
    }
  }
  throw new Error('Could not create your account. Please try again.');
}

function setAvatar(id, avatar) {
  if (!avatars.isValid(avatar)) throw new Error('Unknown avatar');
  if (Number(updateAvatar.run(avatar, id).changes) === 0) throw new Error('Account not found');
  return getUser(id);
}

module.exports = { register, login, getUser, setAvatar, emailTaken, markEmailVerified, googleSignIn };
