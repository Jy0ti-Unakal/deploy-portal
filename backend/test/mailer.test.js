const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');

const originalCreateTransport = nodemailer.createTransport;
const envKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'NODE_ENV'];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const sentMessages = [];
let sendError = null;

nodemailer.createTransport = (options) => ({
  sendMail: async (message) => {
    assert.equal(options.host, 'smtp.test.invalid');
    sentMessages.push(message);
    if (sendError) throw sendError;
  },
});

Object.assign(process.env, {
  SMTP_HOST: 'smtp.test.invalid',
  SMTP_PORT: '587',
  SMTP_USER: 'test-user',
  SMTP_PASS: 'test-password',
  MAIL_FROM: 'portal@example.test',
  NODE_ENV: 'test',
});

const mailer = require('../mailer');

test('sends reset and password-change notices through the configured transport', async () => {
  const resetResult = await mailer.sendResetEmail('user@example.test', 'https://portal.test/reset?token=sample');
  const resetMessage = sentMessages[0];
  assert.equal(resetResult, 'email');
  assert.equal(resetMessage.to, 'user@example.test');
  assert.match(resetMessage.text, /valid for 30 minutes/);
  assert.match(resetMessage.text, /https:\/\/portal\.test\/reset\?token=sample/);

  const changeResult = await mailer.sendPasswordChangedNotice('user@example.test', 'account');
  const changeMessage = sentMessages[1];
  assert.equal(changeResult, 'email');
  assert.equal(changeMessage.to, 'user@example.test');
  assert.match(changeMessage.subject, /password was changed/i);
  assert.match(changeMessage.text, /from account settings/);

  sendError = Object.assign(new Error('SMTP delivery failed'), { code: 'ETIMEDOUT' });
  await assert.rejects(
    mailer.sendPasswordChangedNotice('user@example.test', 'reset'),
    (error) => error.code === 'ETIMEDOUT'
  );
});

test('does not expose reset links when SMTP is unavailable in production', async () => {
  const originalWarn = console.warn;
  const warnings = [];
  delete process.env.SMTP_HOST;
  process.env.NODE_ENV = 'production';
  console.warn = (message) => warnings.push(String(message));
  try {
    const result = await mailer.sendResetEmail('user@example.test', 'https://portal.test/reset?token=secret');
    assert.equal(result, 'none');
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /secret|user@example\.test/);
  } finally {
    console.warn = originalWarn;
  }
});

test.after(() => {
  nodemailer.createTransport = originalCreateTransport;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
