// "npm run mail:test [to-address]" — checks the SMTP settings in .env and sends a test email.
const mailer = require('../src/mailer');

(async () => {
  console.log(mailer.describe());
  const check = await mailer.verify();
  if (!check.ok) {
    console.error(`\n✖ Email is not working: ${check.reason}`);
    process.exit(1);
  }
  const to = process.argv[2] || process.env.SMTP_USER;
  await mailer.send({
    to,
    subject: 'Strawberry Outbreak — test email',
    text: 'Your email settings work. Players will now receive their verification codes by email.'
  });
  console.log(`\n✔ Connected to the mail server and sent a test email to ${to}. Check the inbox (and Spam).`);
})().catch(error => {
  console.error(`\n✖ ${error.message}`);
  process.exit(1);
});
