const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.DB_FILE = ':memory:';
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const { db } = require('../src/db');
const auth = require('../src/auth');
const google = require('../src/google');

const NONCE = { value: 'nonce-123', expiresAt: Date.now() + 60_000 };
const payload = (extra = {}) => ({
  sub: '1001', email: 'Jane.Doe@Gmail.com', email_verified: true, name: 'Jane Doe', given_name: 'Jane', nonce: NONCE.value, ...extra
});
const profile = (extra = {}) => google.profileFrom(payload(extra), NONCE);
const row = id => db.prepare('SELECT username, email, email_verified, google_id, avatar FROM users WHERE id = ?').get(id);

test('a valid token payload becomes a profile with a lower-case email', () => {
  assert.deepEqual(profile(), { googleId: '1001', email: 'jane.doe@gmail.com', name: 'Jane Doe', givenName: 'Jane' });
});

test('tokens with an unverified email, a wrong/missing nonce or no subject are refused', () => {
  assert.throws(() => profile({ email_verified: false }), /not verified/);
  assert.throws(() => profile({ email_verified: 'true' }), /not verified/);
  assert.throws(() => profile({ nonce: 'other-nonce' }), /expired/);
  assert.throws(() => profile({ nonce: undefined }), /expired/);
  assert.throws(() => google.profileFrom(payload(), undefined), /expired/); // session has no nonce
  assert.throws(() => google.profileFrom(payload(), { ...NONCE, expiresAt: Date.now() - 1 }), /expired/);
  assert.throws(() => profile({ sub: '' }), /failed/);
});

test('verifyCredential rejects tokens Google does not accept, without leaking details', async () => {
  google._setVerifier(async () => { throw new Error('Wrong recipient, payload audience != requiredAudience'); });
  const warn = console.warn; console.warn = () => {};
  try {
    await assert.rejects(() => google.verifyCredential('x'.repeat(40), NONCE), error => error.status === 401 && /failed/.test(error.message));
  } finally { console.warn = warn; google._setVerifier(null); }
  await assert.rejects(() => google.verifyCredential(123, NONCE), /failed/);
});

test('verifyCredential passes a token Google accepts', async () => {
  google._setVerifier(async token => (token === 'good-token-'.repeat(3) ? payload() : null));
  try {
    assert.equal((await google.verifyCredential('good-token-'.repeat(3), NONCE)).googleId, '1001');
  } finally { google._setVerifier(null); }
});

test('first Google sign-in creates a verified account with a player name from the Google name', async () => {
  const { user, created } = await auth.googleSignIn(profile({ sub: 'g-new' , email: 'new.player@gmail.com', name: 'Zoë Ñuñez' }), 'ninja');
  assert.equal(created, true);
  assert.equal(user.username, 'Zoe_Nunez');
  assert.equal(user.avatar, 'ninja');
  assert.equal(user.weapon, 'blaster');
  assert.deepEqual({ ...row(user.id) }, { username: 'Zoe_Nunez', email: 'new.player@gmail.com', email_verified: 1, google_id: 'g-new', avatar: 'ninja' });
  // Google accounts have no usable password.
  await assert.rejects(() => auth.login('Zoe_Nunez', ''), /Incorrect/);
  await assert.rejects(() => auth.login('Zoe_Nunez', 'password123'), /Incorrect/);

  // Signing in again logs into the same account.
  const again = await auth.googleSignIn(profile({ sub: 'g-new', email: 'new.player@gmail.com' }));
  assert.equal(again.created, false);
  assert.equal(again.user.id, user.id);
});

test('a taken or unusable name gets a number, and bad avatars fall back to the default', async () => {
  await auth.register('Sam_Lee', 'password123', 'sam.lee.other@example.com');
  const { user } = await auth.googleSignIn(profile({ sub: 'g-sam', email: 'sam@gmail.com', name: 'Sam Lee' }), 'not-an-avatar');
  assert.match(user.username, /^Sam_Lee_\d+$/);
  assert.equal(user.avatar, 'soldier');
  const { user: short } = await auth.googleSignIn(profile({ sub: 'g-x', email: 'xy@gmail.com', name: '李', given_name: '' }));
  assert.equal(short.username, 'survivor');
  const { user: fromEmail } = await auth.googleSignIn(profile({ sub: 'g-e', email: 'cool.cat99@gmail.com', name: '', given_name: '' }));
  assert.equal(fromEmail.username, 'cool_cat99');
});

test('an existing account with the same email is linked instead of duplicated', async () => {
  const existing = await auth.register('Linked_Player', 'password123', 'linked@example.com', 'robot');
  const { user, created } = await auth.googleSignIn(profile({ sub: 'g-link', email: 'Linked@Example.com' }));
  assert.equal(created, false);
  assert.equal(user.id, existing.id);
  assert.equal(user.username, 'Linked_Player');
  assert.equal(row(existing.id).google_id, 'g-link');
  assert.equal(row(existing.id).email_verified, 1);
  // The password still works for this account too.
  assert.equal((await auth.login('Linked_Player', 'password123')).id, existing.id);
});

test('an email already linked to a different Google account is refused', async () => {
  await auth.googleSignIn(profile({ sub: 'g-owner', email: 'shared@example.com' }));
  await assert.rejects(() => auth.googleSignIn(profile({ sub: 'g-intruder', email: 'shared@example.com' })),
    error => error.status === 409 && /different Google account/.test(error.message));
});
