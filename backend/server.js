require('dotenv').config();
const crypto = require('crypto');
const mailer = require('./mailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const path = require('path');
const dns = require('dns');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) { console.error('JWT_SECRET is missing in .env'); process.exit(1); }
const express = require('express');
const cors = require('cors');
const db = require('./db');
const deployer = require('./deployer');

const app = express();
app.use(cors());
app.use(express.json());
app.use(cookieParser());

// Keep infrastructure secrets and removed deployment fields out of every API response.
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    const sanitize = (value) => {
      if (Array.isArray(value)) return value.map(sanitize);
      if (value instanceof Date) return value;
      if (!value || typeof value !== 'object') return value;
      const copy = {};
      for (const [key, item] of Object.entries(value)) {
        if (!['db_password', 'app_container_id', 'db_container_id', 'environment', 'user_id'].includes(key)) {
          copy[key] = sanitize(item);
        }
      }
      return copy;
    };
    return originalJson(sanitize(payload));
  };
  next();
});

// ---- authentication helpers ----
const COOKIE = 'portal_token';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail = (v) => String(v || '').trim().toLowerCase();
const pwError = (p, c) => {
  if (p.length < 8 || p.length > 72) return 'Password must be 8 to 72 characters.';
  if (c !== undefined && p !== c) return 'Passwords do not match.';
  return null;
};
const signToken = (u, remember) =>
  jwt.sign({ id: u.id, email: u.email }, JWT_SECRET, { expiresIn: remember ? '30d' : '8h' });
const readUser = (req) => {
  try { return jwt.verify(req.cookies[COOKIE], JWT_SECRET); } catch { return null; }
};
const setCookie = (res, token, remember) => {
  const opts = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' };
  if (remember) opts.maxAge = 30 * 24 * 3600 * 1000; // otherwise a session cookie
  res.cookie(COOKIE, token, opts);
};
function requireAuth(req, res, next) {
  const u = readUser(req);
  if (!u) return res.status(401).json({ error: 'Please log in.' });
  req.user = u; // req.user.id comes ONLY from the verified token
  next();
}

// ---- ownership helpers (Phase 1: per-user isolation) ----
// Parse a route id. Returns a positive integer or null.
const parseId = (v) => (/^\d+$/.test(String(v)) ? parseInt(v, 10) : null);

// Load a deployment only if it belongs to this user. Anything else looks like "not found".
async function getOwned(id, userId) {
  const r = await db.query('SELECT * FROM deployments WHERE id = $1 AND user_id = $2', [id, userId]);
  return r.rows[0] || null;
}

// Show the landing page to visitors and the dashboard to signed-in users.
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.get('/', (req, res) => {
  const page = readUser(req) ? 'index.html' : 'landing.html';
  res.sendFile(path.join(PUBLIC_DIR, page));
});
app.get('/index.html', (req, res) => res.redirect('/'));
app.use(express.static(PUBLIC_DIR, { index: false }));

// ---- auth routes ----
app.post('/api/auth/register', async (req, res) => {
  const name = String(req.body.full_name || '').trim();
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Enter your full name.' });
  if (email.length > 254 || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const pe = pwError(password, String(req.body.confirm_password ?? ''));
  if (pe) return res.status(400).json({ error: pe });
  try {
    const hash = await bcrypt.hash(password, 10);
    await db.query('INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, $3)', [name, email, hash]);
    res.status(201).json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'That email is already registered. Try signing in.' });
    console.error(err);
    res.status(500).json({ error: 'Failed to create account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const password = String(req.body.password || '');
  const remember = req.body.remember === true;
  if (!EMAIL_RE.test(email) || !password) return res.status(400).json({ error: 'Enter your email and password.' });
  try {
    const r = await db.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
    const user = r.rows[0];
    if (!user) {
      return res.status(404).json({
        code: 'NO_ACCOUNT',
        error: "You don't have a deployment account yet. Create one to get started.",
      });
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    setCookie(res, signToken(user, remember), remember);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const r = await db.query('SELECT email, full_name FROM users WHERE id = $1', [req.user.id]);
    if (!r.rows[0]) return res.status(401).json({ error: 'Please log in.' });
    res.json({ email: r.rows[0].email, name: r.rows[0].full_name });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Forgot password: same reply whether or not the account exists
app.post('/api/auth/forgot', async (req, res) => {
  const email = cleanEmail(req.body.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const generic = { message: 'If a deployment account exists for that email, a reset link has been sent.' };
  try {
    const r = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (r.rows[0]) {
      const token = crypto.randomBytes(32).toString('hex');
      const hash = crypto.createHash('sha256').update(token).digest('hex'); // only the hash is stored
      await db.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [r.rows[0].id]);
      await db.query(
        `INSERT INTO password_resets (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
        [r.rows[0].id, hash]
      );
      const base = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
      await mailer.sendResetEmail(email, `${base}/reset.html?token=${token}`);
    }
    res.json(generic);
  } catch (err) {
    console.error('Forgot-password error:', err.message);
    res.json(generic);
  }
});

app.post('/api/auth/reset', async (req, res) => {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');
  const pe = pwError(password, String(req.body.confirm_password ?? ''));
  if (pe) return res.status(400).json({ error: pe });
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
  let client;
  try {
    client = await db.pool.connect();
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    await client.query('BEGIN');
    const reset = await client.query(
      `SELECT pr.user_id, u.email FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token_hash = $1 AND pr.used_at IS NULL AND pr.expires_at > NOW()
       FOR UPDATE OF pr`,
      [hash]
    );
    if (!reset.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    }
    const pwHash = await bcrypt.hash(password, 10);
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [pwHash, reset.rows[0].user_id]);
    await client.query(
      'UPDATE password_resets SET used_at = NOW() WHERE token_hash = $1',
      [hash]
    );
    await client.query('COMMIT');
    let notification = 'failed';
    try {
      notification = await mailer.sendPasswordChangedNotice(reset.rows[0].email, 'reset');
    } catch (mailError) {
      console.error('Password-reset notice could not be sent:', mailError.message);
    }
    res.json({ ok: true, notification });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to reset password.' });
  } finally {
    if (client) client.release();
  }
});

// ---- account settings (Phase 2) ----
// NOTE: a wrong current password returns 403, not 401, because the dashboard treats 401 as "logged out".

// ---- email change with verification (Phase 2b) ----
// The account email does NOT change until the user clicks the link sent to the NEW address.

const mailResolver = new dns.promises.Resolver({ timeout: 3000, tries: 1 });

// 'yes' = the domain can receive mail, 'no' = it cannot, 'unknown' = the DNS lookup itself failed
async function mailDomainCheck(email) {
  const domain = email.split('@')[1];
  const missing = (e) => e && (e.code === 'ENOTFOUND' || e.code === 'ENODATA');
  try {
    const mx = await mailResolver.resolveMx(domain);
    if (mx.some((m) => m.exchange && m.exchange !== '.')) return 'yes';
  } catch (e) {
    if (!missing(e)) return 'unknown';
  }
  try { // no MX record: mail can still go to the domain's own address
    const a = await mailResolver.resolve4(domain);
    return a.length ? 'yes' : 'no';
  } catch (e) {
    return missing(e) ? 'no' : 'unknown';
  }
}

// Step 1: ask for a change. Sends a verification link to the new address.
app.post('/api/account/email', requireAuth, async (req, res) => {
  const newEmail = cleanEmail(req.body.new_email);
  const password = String(req.body.current_password || '');
  if (newEmail.length > 254 || !EMAIL_RE.test(newEmail)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (!password) return res.status(400).json({ error: 'Enter your current password.' });
  try {
    const r = await db.query('SELECT id, email, password_hash FROM users WHERE id = $1', [req.user.id]);
    const user = r.rows[0];
    if (!user) return res.status(401).json({ error: 'Please log in.' });
    if (!(await bcrypt.compare(password, user.password_hash))) {
      return res.status(403).json({ error: 'Current password is incorrect.' });
    }
    if (newEmail === user.email) {
      return res.status(400).json({ error: 'That is already your email address.' });
    }
    const recent = await db.query(
      `SELECT 1 FROM email_changes
       WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '60 seconds'`,
      [user.id]
    );
    if (recent.rows[0]) {
      return res.status(429).json({ error: 'A link was just sent. Please wait a minute before asking again.' });
    }
    const taken = await db.query('SELECT 1 FROM users WHERE email = $1', [newEmail]);
    if (taken.rows[0]) return res.status(409).json({ error: 'That email is already used by another account.' });

    const dom = await mailDomainCheck(newEmail);
    if (dom === 'no') {
      return res.status(400).json({ error: "That email domain can't receive mail. Check the spelling." });
    }
    if (dom === 'unknown') {
      return res.status(503).json({ error: "Couldn't check that email domain right now. Check your internet connection and try again." });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex'); // only the hash is stored
    await db.query('DELETE FROM email_changes WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await db.query(
      `INSERT INTO email_changes (user_id, new_email, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')`,
      [user.id, newEmail, hash]
    );

    const base = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
    let delivered;
    try {
      delivered = await mailer.sendVerifyEmailChange(newEmail, `${base}/verify-email.html?token=${token}`);
    } catch (mailErr) {
      console.error('Verification email failed:', mailErr.message);
      await db.query('DELETE FROM email_changes WHERE token_hash = $1', [hash]);
      return res.status(502).json({ error: 'Could not send the verification email. Check the address and the SMTP settings.' });
    }
    res.json({ ok: true, delivered, email: newEmail });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start the email change.' });
  }
});

// Step 2: the link from the email. The token alone proves the person can read that inbox.
app.post('/api/account/email/confirm', async (req, res) => {
  const token = String(req.body.token || '');
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return res.status(400).json({ error: 'This verification link is invalid or has expired.' });
  }
  try {
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    // consuming the token is atomic, so a link works only once
    const used = await db.query(
      `UPDATE email_changes SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING user_id, new_email`,
      [hash]
    );
    const change = used.rows[0];
    if (!change) return res.status(400).json({ error: 'This verification link is invalid or has expired.' });

    const before = await db.query('SELECT email FROM users WHERE id = $1', [change.user_id]);
    const oldEmail = before.rows[0] && before.rows[0].email;
    try {
      await db.query('UPDATE users SET email = $1 WHERE id = $2', [change.new_email, change.user_id]);
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'That email was taken by another account in the meantime.' });
      }
      throw err;
    }
    await db.query('DELETE FROM email_changes WHERE user_id = $1 AND used_at IS NULL', [change.user_id]);
    if (oldEmail) { // tell the old address; a failure here must not undo the change
      mailer.sendEmailChangedNotice(oldEmail, change.new_email)
        .catch((e) => console.error('Notice email failed:', e.message));
    }
    res.json({ ok: true, email: change.new_email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to confirm the email change.' });
  }
});

// Change password: needs the current password; new one is 8 to 72 characters and must be confirmed
app.post('/api/account/password', requireAuth, async (req, res) => {
  const current = String(req.body.current_password || '');
  const next = String(req.body.new_password || '');
  const pe = pwError(next, String(req.body.confirm_password ?? ''));
  if (pe) return res.status(400).json({ error: pe });
  if (!current) return res.status(400).json({ error: 'Enter your current password.' });
  if (current === next) return res.status(400).json({ error: 'New password must be different from the current one.' });
  let client;
  try {
    client = await db.pool.connect();
    await client.query('BEGIN');
    const r = await client.query('SELECT id, email, password_hash FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    const user = r.rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: 'Please log in.' });
    }
    if (!(await bcrypt.compare(current, user.password_hash))) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(next, 10);
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user.id]);
    // any unused "forgot password" links should stop working after a deliberate change
    await client.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await client.query('COMMIT');
    let notification = 'failed';
    try {
      notification = await mailer.sendPasswordChangedNotice(user.email, 'account');
    } catch (mailError) {
      console.error('Password-change notice could not be sent:', mailError.message);
    }
    res.json({ ok: true, notification });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to change password.' });
  } finally {
    if (client) client.release();
  }
});

// Every deployment route below requires a logged-in user
app.use('/api/deployments', requireAuth);

function monitorDeployment(promise, id, label, previousStatus) {
  promise.catch(async (error) => {
    console.error(`${label} failed unexpectedly for deployment ${id}:`, error);
    try {
      await deployer.addLog(id, `${label} failed unexpectedly: ${error.message}`, 'error');
      await db.query(
        `UPDATE deployments
            SET status = $1, updated_at = NOW()
          WHERE id = $2`,
        [previousStatus || 'failed', id]
      );
    } catch (reportError) {
      console.error(`Could not record unexpected ${label} failure for deployment ${id}:`, reportError);
    }
  });
}

const NAME_REGEX = /^[a-z0-9-]+$/;
const REPO_REGEX = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;
const VALID_STATUSES = ['pending', 'deploying', 'running', 'stopped', 'failed'];
const IMAGE_REGEX = /^[a-z0-9][a-z0-9._\/:@-]*$/i;

// Helper: add a log line for a deployment
async function addLog(deploymentId, message, level = 'info') {
  await db.query(
    'INSERT INTO deployment_logs (deployment_id, level, message) VALUES ($1, $2, $3)',
    [deploymentId, level, message]
  );
}

// Health check (public)
app.get('/api/health', async (req, res) => {
  try {
    const info = await db.testConnection();
    res.json({ ok: true, db: info.db });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// CREATE a deployment record (owner = the logged-in user)
app.post('/api/deployments', async (req, res) => {
  const { name, app_image, repo_url } = req.body;

  if (!name || !NAME_REGEX.test(name) || name.length > 50) {
    return res.status(400).json({
      error: 'Name is required: lowercase letters, numbers and hyphens only (max 50 chars).',
    });
  }
  if (app_image) {
    return res.status(400).json({ error: 'New deployments must be created from a GitHub repository.' });
  }
  const repo = typeof repo_url === 'string' ? repo_url.trim().replace(/\/$/, '') : '';
  if (!repo) {
    return res.status(400).json({ error: 'Enter a public GitHub repository URL.' });
  }
  if (repo && (repo.length > 300 || !REPO_REGEX.test(repo))) {
    return res.status(400).json({ error: 'Repo must look like https://github.com/user/repo' });
  }

  const img = (app_image || '').trim();
  if (img && (img.length > 200 || img.includes('://') || !IMAGE_REGEX.test(img))) {
    return res.status(400).json({ error: 'Invalid image name, e.g. nginx:alpine' });
  }

  // for repo deployments the real image tag is created at build time
  const image = repo ? `${name}:unbuilt` : (img || null);

  try {
    const result = await db.query(
      `INSERT INTO deployments (user_id, name, app_image, repo_url)
       VALUES ($1, $2, COALESCE($3, 'nginx:alpine'), $4)
       RETURNING *`,
      [req.user.id, name, image, repo || null]
    );
    const deployment = result.rows[0];
    await addLog(deployment.id, `Deployment "${name}" created${repo ? ' from ' + repo : ''}`);
    res.status(201).json(deployment);
  } catch (err) {
    if (err.code === '23505') {
      // Docker container and network names are global on this machine, so app names are too
      return res.status(409).json({ error: `The name "${name}" is already taken. Please choose a different name.` });
    }
    if (err.code === '23503') {
      // the account in the token no longer exists
      res.clearCookie(COOKIE);
      return res.status(401).json({ error: 'Please log in again.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to create deployment.' });
  }
});

// READ all deployments (only this user's)
app.get('/api/deployments', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, name, app_image, app_port, db_port, status, repo_url,
              created_at, updated_at, active_version, last_healthy_version
         FROM deployments
        WHERE user_id = $1
        ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deployments.' });
  }
});

// READ one deployment
app.get('/api/deployments/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });

  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    res.json(d);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deployment.' });
  }
});

// READ logs for one deployment
app.get('/api/deployments/:id/logs', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });

  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    const result = await db.query(
      'SELECT * FROM deployment_logs WHERE deployment_id = $1 ORDER BY created_at ASC, id ASC',
      [id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch logs.' });
  }
});

// DELETE a deployment (its logs and versions go too, thanks to ON DELETE CASCADE)
app.delete('/api/deployments/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });

  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status === 'deploying') {
      return res.status(409).json({ error: 'Wait for the deployment to finish before deleting.' });
    }
    await deployer.teardown(d.name);
    await db.query('DELETE FROM deployments WHERE id = $1 AND user_id = $2', [id, req.user.id]);
    res.json({ deleted: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete deployment: ' + err.message });
  }
});

// DEPLOY: only allowed from pending or failed. The UPDATE is atomic, so a double-click can't start two deploys.
app.post('/api/deployments/:id/deploy', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });

    const r = await db.query(
      `UPDATE deployments
          SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status IN ('pending','failed') RETURNING *`,
      [id, req.user.id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Deployment is not in a deployable state (needs pending or failed).' });
    }
    monitorDeployment(deployer.deploy(id, d.status), id, 'Deployment', d.status);
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start deployment.' });
  }
});

// STOP
app.post('/api/deployments/:id/stop', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status !== 'running') return res.status(409).json({ error: 'Only running deployments can be stopped.' });
    try {
      await deployer.stop(id, d.name);
    } catch (err) {
      console.error(err);
      await deployer.addLog(id, `Stop failed: ${err.message}`, 'error');
      return res.status(500).json({ error: 'Failed to stop deployment: ' + err.message });
    }
    res.json({ stopped: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to stop deployment.' });
  }
});

// START (restart a stopped one)
app.post('/api/deployments/:id/start', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status !== 'stopped') return res.status(409).json({ error: 'Only stopped deployments can be started.' });
    try {
      await deployer.start(id, d.name);
    } catch (err) {
      console.error(err);
      await deployer.addLog(id, `Start failed: ${err.message}`, 'error');
      return res.status(500).json({ error: 'Failed to start deployment: ' + err.message });
    }
    res.json({ started: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start deployment.' });
  }
});

// Recover interrupted candidates without marking a still-running active release unavailable.
deployer.recoverInterruptedDeployments().catch((err) => {
  console.error('Could not recover interrupted deployments:', err);
});

// Version history for one deployment
app.get('/api/deployments/:id/versions', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    const r = await db.query(
      'SELECT * FROM deployment_versions WHERE deployment_id = $1 ORDER BY version DESC',
      [id]
    );
    res.json(r.rows.map((version) => ({
      ...version,
      is_active: version.version === d.active_version,
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch versions.' });
  }
});

// Summary used by the Logs panel: current deployment and latest failed attempt
app.get('/api/deployments/:id/summary', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  let lineLimit = null;
  if (req.query.lines !== undefined) {
    const rawLimit = String(req.query.lines);
    if (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(Number(rawLimit)) || Number(rawLimit) < 1) {
      return res.status(400).json({ error: 'Lines must be a positive integer.' });
    }
    lineLimit = Math.min(Number(rawLimit), 200);
  }
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    const current = await db.query(
      `SELECT version, image, status, commit_sha, started_at, promoted_at
       FROM deployment_versions
       WHERE deployment_id = $1 AND version = $2`,
      [id, d.active_version]
    );
    const failed = await db.query(
      `SELECT version, image, status, commit_sha, failed_stage, error_category, exit_code, log_tail, started_at, finished_at
       FROM deployment_versions
       WHERE deployment_id = $1 AND status IN ('failed','quarantined')
       ORDER BY version DESC LIMIT 1`,
      [id]
    );
    const inProgress = await db.query(
      `SELECT version, image, commit_sha, started_at
         FROM deployment_versions
        WHERE deployment_id = $1 AND status IN ('in_progress','staged')
        ORDER BY version DESC LIMIT 1`,
      [id]
    );
    const lastFailed = failed.rows[0] || null;
    const summary = {
      current: current.rows[0] || null,
      failed: lastFailed,
      last_failed: lastFailed,
      in_progress: inProgress.rows[0] || null,
      status: d.status,
      app_port: d.app_port,
      db_port: d.db_port,
      name: d.name,
      repo_url: d.repo_url,
      app_image: d.app_image,
    };
    if (lineLimit !== null) {
      const logs = await db.query(
        `SELECT id, deployment_id, level, message, created_at
           FROM deployment_logs
          WHERE deployment_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT $2`,
        [id, lineLimit]
      );
      summary.logs = logs.rows.reverse();
    }
    res.json(summary);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deployment summary.' });
  }
});

// REDEPLOY using the saved repository or image (202: runs in the background)
app.post('/api/deployments/:id/redeploy', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    const r = await db.query(
      `UPDATE deployments
          SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status IN ('running','stopped') RETURNING *`,
      [id, req.user.id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Only running or stopped deployments can be redeployed.' });
    }
    monitorDeployment(deployer.redeploy(id, d.status), id, 'Redeploy', d.status);
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start redeploy.' });
  }
});

// MANUAL ROLLBACK to a previous successful version
app.post('/api/deployments/:id/rollback', async (req, res) => {
  const id = parseId(req.params.id);
  const versionNo = parseInt(req.body.version, 10);
  if (!id || Number.isNaN(versionNo)) return res.status(400).json({ error: 'Invalid id or version.' });
  try {
    const d = await getOwned(id, req.user.id);
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });

    const v = await db.query(
      `SELECT image, commit_sha FROM deployment_versions
       WHERE deployment_id = $1 AND version = $2 AND status = 'healthy'`,
      [id, versionNo]
    );
    if (!v.rows[0]) return res.status(404).json({ error: 'No healthy version with that number.' });
    if (d.active_version === versionNo) {
      return res.status(409).json({ error: 'That version is already running.' });
    }

    const r = await db.query(
      `UPDATE deployments
          SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status IN ('running','stopped') RETURNING *`,
      [id, req.user.id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Only running or stopped deployments can be rolled back.' });
    }
    monitorDeployment(
      deployer.rollbackTo(id, v.rows[0].image, v.rows[0].commit_sha, versionNo, d.status),
      id,
      'Rollback',
      d.status
    );
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start rollback.' });
  }
});


// A stray network/Docker error must never kill the whole API
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err.message));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err && err.message));

// Any unexpected error now returns JSON instead of an HTML page
app.use((err, req, res, next) => {
  console.error('Route error:', err);
  res.status(500).json({ error: 'Server error: ' + err.message });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 API running on http://localhost:${PORT}`));