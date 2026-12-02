const nodemailer = require('nodemailer');

// Sends email through SMTP (e.g. Gmail) when SMTP_HOST, SMTP_USER and SMTP_PASS are set in .env.
// Otherwise — and, outside production, when sending fails — the message is printed to the server
// console instead, so verification still works in local demos.
const PLACEHOLDERS = ['', 'your-16-character-app-password', 'your.address@gmail.com'];
const env = name => (process.env[name] || '').trim();

const host = env('SMTP_HOST');
const user = env('SMTP_USER');
const pass = env('SMTP_PASS').replace(/\s+/g, ''); // Gmail shows app passwords as "abcd efgh ijkl mnop"
const port = Number(env('SMTP_PORT') || 587);
const from = env('MAIL_FROM') || (user ? `Strawberry Outbreak <${user}>` : 'Strawberry Outbreak <no-reply@localhost>');
const production = process.env.NODE_ENV === 'production';
const quiet = process.env.NODE_ENV === 'test';

let problem = null;
if (!host) problem = 'SMTP_HOST is not set';
else if (PLACEHOLDERS.includes(user)) problem = 'SMTP_USER is not set';
else if (PLACEHOLDERS.includes(pass)) problem = 'SMTP_PASS (Gmail App password) is not set';

const transport = problem ? null : nodemailer.createTransport({
  host,
  port,
  secure: env('SMTP_SECURE') ? env('SMTP_SECURE') === 'true' : port === 465,
  auth: { user, pass },
  connectionTimeout: 15000
});

// Every message is also kept here briefly (newest last) so tests can read it.
const outbox = [];

function printToConsole(to, subject, text, reason) {
  if (quiet) return;
  console.log(`\n========== EMAIL NOT SENT (${reason}) — printed here instead ==========\n` +
    `To: ${to}\nSubject: ${subject}\n\n${text}\n` +
    '=====================================================================\n');
}

// Turns common SMTP errors into a hint that says what to fix.
function explain(error) {
  const message = String(error && (error.response || error.message) || error);
  if (/535|534|Username and Password not accepted|Invalid login|BadCredentials/i.test(message)) {
    return `Gmail rejected the login for ${user}. Use a 16-letter App password ` +
      '(https://myaccount.google.com/apppasswords), not your normal password, and make sure 2-Step Verification is on.';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ESOCKET|EAI_AGAIN/i.test(message)) {
    return `Cannot reach ${host}:${port}. Check your internet connection or firewall.`;
  }
  return message;
}

async function send({ to, subject, text, html }) {
  outbox.push({ to, subject, text });
  if (outbox.length > 20) outbox.shift();

  if (!transport) {
    printToConsole(to, subject, text, problem);
    return { delivered: false };
  }
  try {
    await transport.sendMail({ from, to, subject, text, html });
    return { delivered: true };
  } catch (error) {
    console.error(`[email] Sending to ${to} failed: ${explain(error)}`);
    if (production) throw error;
    printToConsole(to, subject, text, 'SMTP error — see the message above');
    return { delivered: false };
  }
}

// Used by "npm run mail:test" and at start-up.
async function verify() {
  if (!transport) return { ok: false, reason: problem };
  try {
    await transport.verify();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: explain(error) };
  }
}

function describe() {
  return transport
    ? `Email: sending verification codes through ${host} as ${user}`
    : `Email: ${problem} — verification codes will be printed in this terminal (see .env)`;
}

module.exports = { send, verify, describe, outbox, configured: Boolean(transport) };
