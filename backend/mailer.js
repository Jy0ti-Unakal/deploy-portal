let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch { /* optional */ }

let transport = null;

// Returns a mail transport when SMTP is configured, otherwise null
function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  if (!nodemailer) {
    console.warn('SMTP_HOST is set but nodemailer is not installed. Run: npm install nodemailer');
    return null;
  }
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return transport;
}

const smtpReady = () => !!getTransport();

// Sends one email. Returns:
//   'email'    - sent through SMTP
//   'terminal' - SMTP not configured, printed in the server terminal (development only)
//   'none'     - SMTP not configured in production, nothing was sent
// Throws if SMTP is configured but the send fails.
async function send({ to, subject, text, devText }) {
  const t = getTransport();
  if (t) {
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    return 'email';
  }
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[DEV] Email to ${to}: ${devText || subject}`);
    return 'terminal';
  }
  console.warn('Email is not configured, so the email was not sent.');
  return 'none';
}

function sendResetEmail(to, link) {
  return send({
    to,
    subject: 'Reset your Deployment Portal password',
    text: `Use this link to set a new password (valid for 30 minutes):\n${link}\n\nIf you did not ask for this, ignore this email.`,
    devText: `Password reset link: ${link}`,
  });
}

function sendVerifyEmailChange(to, link) {
  return send({
    to,
    subject: 'Confirm your new Deployment Portal email',
    text: `Someone asked to use this address for a Deployment Portal account.\n\nConfirm the change with this link (valid for 30 minutes):\n${link}\n\nIf this was not you, ignore this email and nothing will change.`,
    devText: `Email verification link: ${link}`,
  });
}

function sendEmailChangedNotice(to, newEmail) {
  return send({
    to,
    subject: 'Your Deployment Portal email was changed',
    text: `The email on your Deployment Portal account was changed to ${newEmail}.\n\nIf this was you, no action is needed.\nIf it was not you, reset your password straight away from the sign-in page.`,
    devText: `Notice: account email changed to ${newEmail}`,
  });
}

function sendPasswordChangedNotice(to, reason) {
  const source = reason === 'reset' ? 'using a password-reset link' : 'from account settings';
  return send({
    to,
    subject: 'Your Deployment Portal password was changed',
    text: `The password for your Deployment Portal account was changed ${source}.\n\nIf this was not you, reset your password straight away and contact the portal administrator.`,
    devText: `Notice: account password changed ${source}`,
  });
}

module.exports = {
  sendResetEmail,
  sendVerifyEmailChange,
  sendEmailChangedNotice,
  sendPasswordChangedNotice,
  smtpReady,
};