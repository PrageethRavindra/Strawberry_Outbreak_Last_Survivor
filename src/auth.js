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

function setAvatar(id, avatar) {
  if (!avatars.isValid(avatar)) throw new Error('Unknown avatar');
  if (Number(updateAvatar.run(avatar, id).changes) === 0) throw new Error('Account not found');
  return getUser(id);
}

module.exports = { register, login, getUser, setAvatar, emailTaken, markEmailVerified };
