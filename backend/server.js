require('dotenv').config();
const crypto = require('crypto');
const mailer = require('./mailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const path = require('path');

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
  req.user = u;
  next();
}

// The dashboard page is only served to logged-in users
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.get('/', (req, res) => {
  if (!readUser(req)) return res.redirect('/login.html');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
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
  try {
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    // consuming the token is atomic, so a link works only once
    const used = await db.query(
      `UPDATE password_resets SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW() RETURNING user_id`,
      [hash]
    );
    if (!used.rows[0]) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    const pwHash = await bcrypt.hash(password, 10);
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [pwHash, used.rows[0].user_id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// Every deployment route below now requires a logged-in user
app.use('/api/deployments', requireAuth);

const NAME_REGEX = /^[a-z0-9-]+$/;
const REPO_REGEX = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;
const VALID_STATUSES = ['pending', 'deploying', 'running', 'stopped', 'failed'];


// Helper: add a log line for a deployment
async function addLog(deploymentId, message, level = 'info') {
  await db.query(
    'INSERT INTO deployment_logs (deployment_id, level, message) VALUES ($1, $2, $3)',
    [deploymentId, level, message]
  );
}

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const info = await db.testConnection();
    res.json({ ok: true, db: info.db });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// CREATE a deployment record
// CREATE a deployment record
// CREATE a deployment record
// CREATE a deployment record
// CREATE a deployment record
app.post('/api/deployments', async (req, res) => {
  const { name, app_image, environment = 'dev', repo_url } = req.body;

  if (!name || !NAME_REGEX.test(name) || name.length > 50) {
    return res.status(400).json({
      error: 'Name is required: lowercase letters, numbers and hyphens only (max 50 chars).',
    });
  }
  if (!['dev', 'staging', 'production'].includes(environment)) {
    return res.status(400).json({ error: 'Environment must be dev, staging or production.' });
  }

  const repo = (repo_url || '').trim().replace(/\/$/, '');
  if (repo && (repo.length > 300 || !REPO_REGEX.test(repo))) {
    return res.status(400).json({ error: 'Repo must look like https://github.com/user/repo' });
  }

  const img = (app_image || '').trim();
  if (img && (img.length > 200 || img.includes('://') || !/^[a-z0-9][a-z0-9._\/:@-]*$/i.test(img))) {
    return res.status(400).json({ error: 'Invalid image name, e.g. nginx:alpine' });
  }

  // for repo deployments the real image tag is created at build time
  const image = repo ? `${name}:unbuilt` : (img || null);

  try {
    const result = await db.query(
      `INSERT INTO deployments (name, app_image, environment, repo_url)
       VALUES ($1, COALESCE($2, 'nginx:alpine'), $3, $4)
       RETURNING *`,
      [name, image, environment, repo || null]
    );
    const deployment = result.rows[0];
    await addLog(deployment.id, `Deployment "${name}" created (${environment})${repo ? ' from ' + repo : ''}`);
    res.status(201).json(deployment);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: `A deployment named "${name}" already exists.` });
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to create deployment.' });
  }
});

// READ all deployments
app.get('/api/deployments', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM deployments ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deployments.' });
  }
});

// READ one deployment
app.get('/api/deployments/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });

  try {
    const result = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Deployment not found.' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deployment.' });
  }
});

// READ logs for one deployment
app.get('/api/deployments/:id/logs', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });

  try {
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

// UPDATE status
app.patch('/api/deployments/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body;

  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${VALID_STATUSES.join(', ')}` });
  }

  try {
    const result = await db.query(
      'UPDATE deployments SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [status, id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Deployment not found.' });
    await addLog(id, `Status changed to "${status}"`);
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update deployment.' });
  }
});

// DELETE a deployment (its logs go too, thanks to ON DELETE CASCADE)
app.delete('/api/deployments/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });

  try {
    const found = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
    const d = found.rows[0];
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status === 'deploying') {
      return res.status(409).json({ error: 'Wait for the deployment to finish before deleting.' });
    }
        if (d.environment === 'production' && req.query.confirm !== 'yes') {
      return res.status(409).json({ error: 'Production deployments need confirmation to delete.' });
    }
    await deployer.teardown(d.name);
    await db.query('DELETE FROM deployments WHERE id = $1', [id]);
    res.json({ deleted: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete deployment: ' + err.message });
  }
});


// DEPLOY: only allowed from pending or failed. The UPDATE is atomic, so a double-click can't start two deploys.
app.post('/api/deployments/:id/deploy', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const r = await db.query(
      `UPDATE deployments SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND status IN ('pending','failed') RETURNING *`,
      [id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Deployment not found, or not in a deployable state (needs pending or failed).' });
    }
    deployer.deploy(id); // NOT awaited: runs in the background
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start deployment.' });
  }
});

// STOP
app.post('/api/deployments/:id/stop', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const r = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
    const d = r.rows[0];
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status !== 'running') return res.status(409).json({ error: 'Only running deployments can be stopped.' });
    await deployer.stop(id, d.name);
    res.json({ stopped: id });
  } catch (err) {
    console.error(err);
    await deployer.addLog(id, `Stop failed: ${err.message}`, 'error');
    res.status(500).json({ error: 'Failed to stop deployment: ' + err.message });
  }
});

// START (redeploy a stopped one)
app.post('/api/deployments/:id/start', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const r = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
    const d = r.rows[0];
    if (!d) return res.status(404).json({ error: 'Deployment not found.' });
    if (d.status !== 'stopped') return res.status(409).json({ error: 'Only stopped deployments can be started.' });
    await deployer.start(id, d.name);
    res.json({ started: id });
  } catch (err) {
    console.error(err);
    await deployer.addLog(id, `Start failed: ${err.message}`, 'error');
    res.status(500).json({ error: 'Failed to start deployment: ' + err.message });
  }
});

// On startup, any deploy that was interrupted by a restart can never finish, so mark it failed
db.query("UPDATE deployments SET status='failed', updated_at=NOW() WHERE status='deploying'")
  .then((r) => r.rowCount && console.log(`Recovered ${r.rowCount} interrupted deployment(s)`))
  .catch(console.error);

// Version history for one deployment
app.get('/api/deployments/:id/versions', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const r = await db.query(
      'SELECT * FROM deployment_versions WHERE deployment_id = $1 ORDER BY version DESC',
      [id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch versions.' });
  }
});

const IMAGE_REGEX = /^[a-z0-9][a-z0-9._\/:@-]*$/i;

// UPDATE to a new image (202: runs in the background)
app.post('/api/deployments/:id/update', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const image = (req.body.image || '').trim();
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  if (!image || image.length > 200 || !IMAGE_REGEX.test(image)) {
    return res.status(400).json({ error: 'Enter a valid image name, e.g. httpd:alpine' });
  }
  try {
    const cur = await db.query('SELECT app_image FROM deployments WHERE id = $1', [id]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Deployment not found.' });
    if (cur.rows[0].app_image === image) return res.status(409).json({ error: 'Already using this image.' });

    const r = await db.query(
      `UPDATE deployments SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND status IN ('running','stopped') RETURNING *`,
      [id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Only running or stopped deployments can be updated.' });
    }
    deployer.redeployApp(id, image, 'Update'); // not awaited
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start update.' });
  }
});

// MANUAL ROLLBACK to a previous successful version
app.post('/api/deployments/:id/rollback', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const versionNo = parseInt(req.body.version, 10);
  if (Number.isNaN(id) || Number.isNaN(versionNo)) return res.status(400).json({ error: 'Invalid id or version.' });
  try {
    const v = await db.query(
      `SELECT image FROM deployment_versions
       WHERE deployment_id = $1 AND version = $2 AND status = 'success'`,
      [id, versionNo]
    );
    if (!v.rows[0]) return res.status(404).json({ error: 'No successful version with that number.' });

    const cur = await db.query('SELECT app_image FROM deployments WHERE id = $1', [id]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Deployment not found.' });
    if (cur.rows[0].app_image === v.rows[0].image) {
      return res.status(409).json({ error: 'That version is already running.' });
    }

    const r = await db.query(
      `UPDATE deployments SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND status IN ('running','stopped') RETURNING *`,
      [id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Only running or stopped deployments can be rolled back.' });
    }
    deployer.redeployApp(id, v.rows[0].image, 'Rollback');
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start rollback.' });
  }
});

// REBUILD from the repo (pulls the latest code, builds a new version, health checks, auto-rollback on failure)
app.post('/api/deployments/:id/rebuild', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });
  try {
    const cur = await db.query('SELECT app_image, repo_url FROM deployments WHERE id = $1', [id]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Deployment not found.' });
    if (!cur.rows[0].repo_url) return res.status(409).json({ error: 'This deployment was not created from a repo.' });

    const r = await db.query(
      `UPDATE deployments SET status = 'deploying', updated_at = NOW()
       WHERE id = $1 AND status IN ('running','stopped') RETURNING *`,
      [id]
    );
    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Only running or stopped deployments can be rebuilt.' });
    }
    deployer.redeployApp(id, cur.rows[0].app_image, 'Rebuild', true); // not awaited
    res.status(202).json(r.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to start rebuild.' });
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