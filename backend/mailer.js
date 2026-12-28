let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch { /* optional */ }

async function sendResetEmail(to, link) {
  if (nodemailer && process.env.SMTP_HOST) {
    const port = Number(process.env.SMTP_PORT || 587);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    await transport.sendMail({
      from: process.env.MAIL_FROM || process.env.SMTP_USER,
      to,
      subject: 'Reset your Deployment Portal password',
      text: `Use this link to set a new password (valid for 30 minutes):\n${link}\n\nIf you did not ask for this, ignore this email.`,
    });
    return;
  }
  // No email configured: only in development, print the link in the server terminal
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[DEV] Password reset link for ${to}: ${link}`);
  } else {
    console.warn('Email is not configured, so the reset email was not sent.');
  }
}

module.exports = { sendResetEmail };