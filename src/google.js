const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');

// "Sign in with Google" (Google Identity Services).
// The browser shows Google's button and receives an ID token (a signed JWT) for this app's client ID.
// The server never trusts what the browser says about the user: it checks the token's signature,
// issuer, audience (our client ID) and expiry with Google's official library, then checks that
// Google verified the email and that the token carries the one-time nonce this session asked for.
const NONCE_TTL = 10 * 60 * 1000; // a sign-in attempt must finish within 10 minutes

class GoogleAuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

// Read lazily so tests (and `node --env-file`) can set it before first use.
const clientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
const configured = () => clientId() !== '';

let client = null;
let clientFor = null;
async function verifyWithGoogle(idToken) {
  if (!client || clientFor !== clientId()) {
    client = new OAuth2Client(clientId());
    clientFor = clientId();
  }
  // Checks the RS256 signature against Google's published keys, the issuer, aud === our client ID and exp.
  const ticket = await client.verifyIdToken({ idToken, audience: clientId() });
  return ticket.getPayload();
}
let verifier = verifyWithGoogle;

// A fresh random nonce for one sign-in attempt; the caller stores it in the session.
function newNonce(now = Date.now()) {
  return { value: crypto.randomBytes(24).toString('base64url'), expiresAt: now + NONCE_TTL };
}

function sameNonce(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Turns a verified token payload into the profile the app uses, after the app-level checks.
function profileFrom(payload, expectedNonce, now = Date.now()) {
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) throw new GoogleAuthError('Google sign-in failed. Please try again.');
  if (!expectedNonce || expectedNonce.expiresAt < now || !payload.nonce || !sameNonce(payload.nonce, expectedNonce.value)) {
    throw new GoogleAuthError('This Google sign-in has expired. Please try again.');
  }
  if (typeof payload.email !== 'string' || payload.email_verified !== true) {
    throw new GoogleAuthError('Your Google account email is not verified, so it cannot be used here.', 403);
  }
  return {
    googleId: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name : '',
    givenName: typeof payload.given_name === 'string' ? payload.given_name : ''
  };
}

// credential: the ID token from the Google button. expectedNonce: the nonce stored in this session.
async function verifyCredential(credential, expectedNonce) {
  if (!configured()) throw new GoogleAuthError('Google sign-in is not set up on this server.', 404);
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 4096) {
    throw new GoogleAuthError('Google sign-in failed. Please try again.');
  }
  let payload;
  try {
    payload = await verifier(credential);
  } catch (error) {
    console.warn(`Google sign-in: token rejected (${error.message})`);
    throw new GoogleAuthError('Google sign-in failed. Please try again.');
  }
  return profileFrom(payload, expectedNonce);
}

module.exports = {
  GoogleAuthError, configured, clientId, newNonce, profileFrom, verifyCredential, NONCE_TTL,
  // Tests replace the network call to Google with their own function.
  _setVerifier: fn => { verifier = fn || verifyWithGoogle; }
};
