const crypto = require('node:crypto');
const { db } = require('./db');
const mailer = require('./mailer');

// Email two-step verification: 6-digit one-time codes sent by email.
const CODE_TTL = 10 * 60 * 1000;      // a code is valid for 10 minutes
const MAX_ATTEMPTS = 5;               // wrong guesses allowed per code
const RESEND_COOLDOWN = 30 * 1000;    // wait between two emails
const MAX_CODES_PER_HOUR = 6;         // emails per account per hour

class VerificationError extends Error {
  constructor(message, status = 400, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const stmts = {
  // The resend cool-down only applies while a code is still waiting to be used.
  latest: db.prepare(`SELECT created_at FROM verification_codes
    WHERE user_id = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1`),
  countSince: db.prepare('SELECT COUNT(*) AS n FROM verification_codes WHERE user_id = ? AND created_at > ?'),
  retireAll: db.prepare('UPDATE verification_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL'),
  insert: db.prepare(`INSERT INTO verification_codes (user_id, email, purpose, code_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`),
  remove: db.prepare('DELETE FROM verification_codes WHERE id = ?'),
  active: db.prepare(`SELECT * FROM verification_codes
    WHERE user_id = ? AND purpose = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1`),
  attempt: db.prepare('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?'),
  use: db.prepare('UPDATE verification_codes SET used_at = ? WHERE id = ?')
};

// Codes are never stored in plain text: salt + SHA-256 hash.
function hashCode(code, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex')}`;
}
function codeMatches(code, stored) {
  const [salt] = stored.split(':');
  const a = Buffer.from(hashCode(code, salt));
  const b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeEmail(email) {
  if (typeof email !== 'string') throw new VerificationError('Enter a valid email address');
  const value = email.trim().toLowerCase();
  if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) throw new VerificationError('Enter a valid email address');
  return value;
}

// prageeth@gmail.com -> pr*****h@gmail.com
function maskEmail(email) {
  const [name, domain] = email.split('@');
  const visible = name.length <= 2 ? name[0] : name.slice(0, 2);
  const last = name.length > 3 ? name.slice(-1) : '';
  return `${visible}${'*'.repeat(Math.max(1, name.length - visible.length - last.length))}${last}@${domain}`;
}

async function sendCode(userId, email, purpose) {
  const now = Date.now();
  const last = stmts.latest.get(userId);
  if (last && now - last.created_at < RESEND_COOLDOWN) {
    const wait = Math.ceil((RESEND_COOLDOWN - (now - last.created_at)) / 1000);
    throw new VerificationError(`Please wait ${wait}s before requesting another code.`, 429, wait);
  }
  if (stmts.countSince.get(userId, now - 60 * 60 * 1000).n >= MAX_CODES_PER_HOUR) {
    throw new VerificationError('Too many codes requested. Try again in an hour.', 429, 3600);
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  stmts.retireAll.run(now, userId); // only the newest code works
  const { lastInsertRowid } = stmts.insert.run(userId, email, purpose, hashCode(code), now + CODE_TTL, now);

  const action = { register: 'finish creating your account', login: 'log in', 'add-email': 'confirm your email' }[purpose];
  let result;
  try {
    result = await mailer.send({
      to: email,
      subject: 'Your Neon Outbreak verification code',
      text: `Your verification code is ${code}\n\nEnter it in the game to ${action}. ` +
        'It expires in 10 minutes.\nIf this was not you, ignore this email and nobody can log in without the code.',
      html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;background:#0a0c1f;color:#e9ecff;border-radius:16px;border:1px solid #2a2f66">
        <h2 style="margin:0 0 8px;color:#22e1ff;letter-spacing:2px;text-transform:uppercase">Neon Outbreak</h2>
        <p>Enter this code in the game to ${action}:</p>
        <p style="font-size:34px;font-weight:bold;letter-spacing:8px;margin:16px 0;color:#ff3ea5">${code}</p>
        <p style="color:#8d95c4;font-size:13px">It expires in 10 minutes. If this was not you, ignore this email —
        nobody can log in without the code.</p></div>`
    });
  } catch (error) {
    stmts.remove.run(lastInsertRowid);
    throw new VerificationError('The verification email could not be sent. Try again later.', 502);
  }
  return {
    email: maskEmail(email),
    expiresIn: CODE_TTL / 1000,
    resendIn: RESEND_COOLDOWN / 1000,
    delivered: result.delivered
  };
}

// Checks a code; returns the email it was sent to. Each wrong guess counts towards MAX_ATTEMPTS.
function checkCode(userId, code, purpose) {
  const row = stmts.active.get(userId, purpose);
  if (!row || row.expires_at <= Date.now()) {
    throw new VerificationError('This code has expired. Request a new one.', 410);
  }
  const guess = String(code ?? '').trim();
  stmts.attempt.run(row.id);
  if (/^\d{6}$/.test(guess) && codeMatches(guess, row.code_hash)) {
    stmts.use.run(Date.now(), row.id);
    return row.email;
  }
  const left = MAX_ATTEMPTS - (row.attempts + 1);
  if (left <= 0) {
    stmts.use.run(Date.now(), row.id);
    throw new VerificationError('Too many wrong attempts. Request a new code.', 429);
  }
  throw new VerificationError(`Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.`);
}

module.exports = {
  VerificationError, sendCode, checkCode, normalizeEmail, maskEmail,
  CODE_TTL, MAX_ATTEMPTS, RESEND_COOLDOWN, MAX_CODES_PER_HOUR
};
