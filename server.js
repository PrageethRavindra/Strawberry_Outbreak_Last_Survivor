const express = require('express');
const session = require('express-session');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const auth = require('./src/auth');
const runs = require('./src/runs');
const banana = require('./src/banana');
const scores = require('./src/scores');
const stats = require('./src/stats');
const verification = require('./src/verification');
const mailer = require('./src/mailer');
const armory = require('./src/armory');
const google = require('./src/google');
const { SqliteStore, sessionSecret } = require('./src/session-store');

const app = express();
const PORT = Number(process.env.PORT || 3443);
const HTTP_PORT = Number(process.env.HTTP_PORT || 3000);
const TLS_KEY_FILE = process.env.TLS_KEY_FILE || path.join(__dirname, 'certs', 'key.pem');
const TLS_CERT_FILE = process.env.TLS_CERT_FILE || path.join(__dirname, 'certs', 'cert.pem');
// Set TRUST_PROXY (e.g. "1") when a reverse proxy terminates HTTPS and forwards X-Forwarded-Proto.
const TRUST_PROXY = process.env.TRUST_PROXY;

app.disable('x-powered-by');
if (TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY);

// HTTPS only: redirect plain HTTP and tell browsers to stick to HTTPS.
app.use((req, res, next) => {
  if (!req.secure) {
    const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
    const port = TRUST_PROXY || PORT === 443 ? '' : `:${PORT}`;
    return res.redirect(308, `https://${host}${port}${req.originalUrl}`);
  }
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '12kb' }));
app.use(session({
  name: '__Host-sid', // __Host- prefix: browser only accepts it over HTTPS, host-only, path=/
  secret: sessionSecret(),
  store: new SqliteStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

function requireUser(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Please log in' });
  next();
}
function respondError(res, error) {
  res.status(error.status || 400).json({ error: error.message, retryAfter: error.retryAfter });
}
const regenerate = req => new Promise((resolve, reject) =>
  req.session.regenerate(err => (err ? reject(err) : resolve())));

// ---- Two-step login: password (step 1) + 6-digit code sent by email (step 2) ----
// Between the steps the session only holds `pending`; `user` is set after the code is verified.
const PENDING_TTL = 15 * 60 * 1000;

function pendingOf(req) {
  const pending = req.session.pending;
  if (!pending || pending.expiresAt < Date.now()) return null;
  return pending;
}

async function beginVerification(req, res, user, purpose, email) {
  const info = await verification.sendCode(user.id, email, purpose);
  await regenerate(req); // fresh session id, still not logged in
  req.session.pending = { userId: user.id, username: user.username, purpose, email, expiresAt: Date.now() + PENDING_TTL };
  res.json({ verify: { ...info, purpose } });
}

app.get('/api/health', (_, res) => res.json({ status: 'OK', game: 'Neon Outbreak' }));

// Sign up step 1: create the account (email unverified) and email a code.
app.post('/api/auth/register', async (req, res) => {
  try {
    const user = await auth.register(req.body.username, req.body.password, req.body.email, req.body.avatar);
    await beginVerification(req, res, user, 'register', user.email);
  } catch (error) { respondError(res, error); }
});

// Log in step 1: check the password, then email a code (or ask for an email first).
app.post('/api/auth/login', async (req, res) => {
  try {
    const user = await auth.login(req.body.username, req.body.password);
    if (!user.email) {
      // Account created before email verification existed: it must add one first.
      await regenerate(req);
      req.session.pending = { userId: user.id, username: user.username, purpose: 'add-email', email: null,
        expiresAt: Date.now() + PENDING_TTL };
      return res.json({ needsEmail: true });
    }
    await beginVerification(req, res, user, 'login', user.email);
  } catch (error) { respondError(res, error); }
});

// Older accounts: provide an email address, which is then verified with a code.
app.post('/api/auth/email', async (req, res) => {
  try {
    const pending = pendingOf(req);
    if (!pending || pending.purpose !== 'add-email') return res.status(401).json({ error: 'Please log in again' });
    const email = verification.normalizeEmail(req.body.email);
    if (auth.emailTaken(email, pending.userId)) throw new Error('This email is already used by another account');
    await beginVerification(req, res, { id: pending.userId, username: pending.username }, 'add-email', email);
  } catch (error) { respondError(res, error); }
});

// Step 2: check the emailed code; only now is the player logged in.
app.post('/api/auth/verify', async (req, res) => {
  try {
    const pending = pendingOf(req);
    if (!pending || !pending.email) return res.status(401).json({ error: 'Your verification expired. Please log in again.' });
    const email = verification.checkCode(pending.userId, req.body.code, pending.purpose);
    const user = auth.markEmailVerified(pending.userId, email);
    await regenerate(req); // new session id for the logged-in session (prevents session fixation)
    req.session.user = user;
    res.json({ user });
  } catch (error) { respondError(res, error); }
});

app.post('/api/auth/resend', async (req, res) => {
  try {
    const pending = pendingOf(req);
    if (!pending || !pending.email) return res.status(401).json({ error: 'Your verification expired. Please log in again.' });
    await beginVerification(req, res, { id: pending.userId, username: pending.username }, pending.purpose, pending.email);
  } catch (error) { respondError(res, error); }
});

// ---- Sign in / sign up with Google ----
// 1. The browser asks for the settings; the server stores a one-time nonce in the session.
// 2. Google's button returns an ID token containing that nonce; the server verifies the token
//    with Google, logs in the linked account (or links / creates one) and starts a new session.
// Google has already verified the email address, so no emailed code is needed here.
app.get('/api/auth/google', (req, res) => {
  if (!google.configured()) return res.json({ enabled: false });
  const nonce = google.newNonce();
  req.session.googleNonce = nonce;
  res.json({ enabled: true, clientId: google.clientId(), nonce: nonce.value });
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const expected = req.session.googleNonce;
    delete req.session.googleNonce; // one attempt per nonce, whatever the outcome
    const profile = await google.verifyCredential(req.body.credential, expected);
    const { user, created } = await auth.googleSignIn(profile, req.body.avatar);
    if (!user) throw new Error('Account not found');
    await regenerate(req); // new session id for the logged-in session (prevents session fixation)
    req.session.user = user;
    res.json({ user, created });
  } catch (error) { respondError(res, error); }
});

app.post('/api/auth/cancel', (req, res) => {
  delete req.session.pending;
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  if (req.session.user) return res.json({ user: auth.getUser(req.session.user.id) });
  const pending = pendingOf(req);
  res.json({
    user: null,
    pending: pending && { purpose: pending.purpose, email: pending.email && verification.maskEmail(pending.email) }
  });
});
app.post('/api/auth/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.post('/api/run/start', requireUser, (req, res) => {
  try { res.json({ run: runs.publicRun(runs.start(req.session.user.id)) }); }
  catch (error) { respondError(res, error); }
});
app.get('/api/run/status', requireUser, (req, res) => {
  res.json({ run: runs.publicRun(runs.get(req.session.user.id)) });
});
app.post('/api/run/death', requireUser, (req, res) => {
  try { res.json({ run: runs.publicRun(runs.die(req.session.user.id)) }); }
  catch (error) { respondError(res, error); }
});
app.post('/api/run/forfeit', requireUser, (req, res) => {
  try { res.json({ run: runs.publicRun(runs.forfeit(req.session.user.id)) }); }
  catch (error) { respondError(res, error); }
});
app.post('/api/run/complete-stage', requireUser, (req, res) => {
  try {
    const stage = req.body.stage;
    const run = runs.completeStage(req.session.user.id, stage);
    if (run.status === 'won') scores.record(req.session.user.id, req.session.user.username, run);
    res.json({ run: runs.publicRun(run) });
  } catch (error) { respondError(res, error); }
});
app.get('/api/rescue/question', requireUser, async (req, res) => {
  try {
    let run = runs.get(req.session.user.id);
    if (!run || run.status !== 'awaiting_rescue') return res.status(409).json({ error: 'No pending rescue' });
    if (!run.pendingPuzzle) run = runs.pendingPuzzle(req.session.user.id, await banana.getPuzzle());
    res.json({ question: run.pendingPuzzle.question });
  } catch (error) { res.status(503).json({ error: 'Banana API unavailable. Retry loading this puzzle.' }); }
});
app.post('/api/rescue/answer', requireUser, (req, res) => {
  try {
    const run = runs.answer(req.session.user.id, req.body.answer);
    res.json({ correct: run.status === 'playing', run: runs.publicRun(run) });
  } catch (error) { respondError(res, error); }
});
app.post('/api/me/avatar', requireUser, (req, res) => {
  try {
    const user = auth.setAvatar(req.session.user.id, req.body.avatar);
    req.session.user = { ...req.session.user, avatar: user.avatar };
    res.json({ user });
  } catch (error) { respondError(res, error); }
});
// ---- Armory: equip weapons, and unlock new ones by solving Banana puzzles ----
app.get('/api/armory', requireUser, (req, res) => {
  try { res.json({ armory: armory.summary(req.session.user.id) }); }
  catch (error) { respondError(res, error); }
});
app.post('/api/armory/equip', requireUser, (req, res) => {
  try { res.json({ armory: armory.equip(req.session.user.id, req.body.weapon) }); }
  catch (error) { respondError(res, error); }
});
// Unlock step 1: returns the next Banana puzzle for the chosen locked weapon.
app.post('/api/armory/puzzle', requireUser, async (req, res) => {
  try {
    res.json({ puzzle: await armory.startPurchase(req.session.user.id, req.body.weapon, banana.getPuzzle) });
  } catch (error) {
    if (error instanceof armory.ArmoryError) return respondError(res, error);
    res.status(503).json({ error: 'Banana API unavailable. Try again in a moment.' });
  }
});
// Unlock step 2: a correct answer counts towards the weapon; the last one unlocks + equips it.
app.post('/api/armory/answer', requireUser, (req, res) => {
  try { res.json(armory.answerPurchase(req.session.user.id, req.body.answer)); }
  catch (error) { respondError(res, error); }
});
app.get('/api/me/stats', requireUser, (req, res) => {
  res.json({ stats: stats.forUser(req.session.user.id) });
});
app.get('/api/leaderboard', (_, res) => res.json({ entries: scores.list() }));

// Prints whether verification emails will really be sent, and why not if they won't.
async function reportEmailStatus() {
  console.log(mailer.describe());
  if (!mailer.configured) return;
  const check = await mailer.verify();
  console.log(check.ok ? 'Email: connected to the mail server ✔' : `Email: NOT working — ${check.reason}`);
}

function start() {
  reportEmailStatus();
  if (TRUST_PROXY) {
    // TLS is handled by the proxy in front of us.
    return app.listen(PORT, () => console.log(`Game listening on port ${PORT} behind an HTTPS proxy`));
  }
  if (!fs.existsSync(TLS_KEY_FILE) || !fs.existsSync(TLS_CERT_FILE)) {
    console.error(`HTTPS certificate not found (${TLS_KEY_FILE}, ${TLS_CERT_FILE}).\n` +
      'Run "npm run cert" for a local self-signed certificate, set TLS_KEY_FILE/TLS_CERT_FILE, ' +
      'or set TRUST_PROXY when running behind an HTTPS reverse proxy.');
    process.exit(1);
  }
  const tls = { key: fs.readFileSync(TLS_KEY_FILE), cert: fs.readFileSync(TLS_CERT_FILE) };
  https.createServer(tls, app).listen(PORT, () => console.log(`Game running at https://localhost:${PORT}`));
  if (HTTP_PORT) {
    // Plain HTTP only redirects to HTTPS (handled by the middleware above).
    http.createServer(app).listen(HTTP_PORT, () =>
      console.log(`Redirecting http://localhost:${HTTP_PORT} to HTTPS`));
  }
}

if (require.main === module) start();
module.exports = app;