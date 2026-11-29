const Docker = require('dockerode');
const crypto = require('crypto');
const net = require('net');
const db = require('./db');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const docker = new Docker(); // auto-connects to Docker Desktop on Windows
const DB_IMAGE = 'postgres:16-alpine';

async function addLog(id, message, level = 'info') {
  console.log(`[deployment ${id}] ${message}`);
  // ignore errors: the deployment may have been deleted meanwhile
  await db.query(
    'INSERT INTO deployment_logs (deployment_id, level, message) VALUES ($1, $2, $3)',
    [id, level, message]
  ).catch(() => {});
}

async function setStatus(id, status) {
  await db.query('UPDATE deployments SET status = $1, updated_at = NOW() WHERE id = $2', [status, id]);
  await addLog(id, `Status changed to "${status}"`);
}

function pullImage(image) {
  return new Promise((resolve, reject) => {
    docker.pull(image, (err, stream) => {
      if (err) return reject(err);
      stream.on('error', reject);
      docker.modem.followProgress(stream, (err2) => (err2 ? reject(err2) : resolve()));
    });
  });
}
async function startVersion(id, image) {
  const r = await db.query(
    `INSERT INTO deployment_versions (deployment_id, version, image)
     VALUES ($1, COALESCE((SELECT MAX(version) FROM deployment_versions WHERE deployment_id = $1), 0) + 1, $2)
     RETURNING id, version`,
    [id, image]
  );
  return r.rows[0];
}

async function finishVersion(versionId, status) {
  await db.query(
    'UPDATE deployment_versions SET status = $1, finished_at = NOW() WHERE id = $2',
    [status, versionId]
  ).catch(() => {});
}

async function ensureImage(image) {
  try {
    await docker.getImage(image).inspect(); // already on this PC
  } catch (e) {
    if (e.statusCode !== 404) throw e;
    await pullImage(image);                 // only download if missing
  }
}

async function healthCheck(id, port, timeoutMs = 30000) {
  const url = `http://localhost:${port}`;
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt++;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.status < 500) {
        await addLog(id, `Health check passed (HTTP ${res.status}) on attempt ${attempt}`);
        return;
      }
      await addLog(id, `Health check attempt ${attempt}: HTTP ${res.status}`, 'warn');
    } catch {
      await addLog(id, `Health check attempt ${attempt}: no response yet`, 'warn');
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Health check failed: ${url} did not respond within ${timeoutMs / 1000}s`);
}

const lastLines = (t, n = 6) => String(t).trim().split('\n').slice(-n).join(' | ').slice(0, 600);

// Run a program with an argument list (safe: no shell, no string concatenation)
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args,
      { maxBuffer: 20 * 1024 * 1024, timeout: 300000, windowsHide: true, ...opts },
      (err, stdout, stderr) => {
        const out = `${stdout}\n${stderr}`.trim();
        if (err) { err.output = out; return reject(err); }
        resolve(out);
      });
  });
}

// Clone the repo, check for a Dockerfile, build a versioned image. Returns the image tag.
async function buildFromRepo(id, d, versionNo) {
  const tag = `${d.name}:v${versionNo}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${d.name}-`));
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  try {
    await addLog(id, `Cloning ${d.repo_url} ...`);
    try {
      await run('git', ['clone', '--depth', '1', '--', d.repo_url, dir], { env: gitEnv, timeout: 120000 });
    } catch (e) {
      throw new Error(`git clone failed: ${lastLines(e.output || e.message)}`);
    }
    const commit = (await run('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'])).trim();
    await addLog(id, `Cloned commit ${commit}`);

    if (!fs.existsSync(path.join(dir, 'Dockerfile'))) {
      throw new Error('No Dockerfile found in the repository root');
    }
    await addLog(id, `Dockerfile found. Building image ${tag} (first build can take a few minutes)...`);
    try {
      await run('docker', ['build', '-t', tag, dir], { timeout: 600000 });
    } catch (e) {
      throw new Error(`docker build failed: ${lastLines(e.output || e.message)}`);
    }
    await addLog(id, `Image ${tag} built from commit ${commit}`);
    return tag;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp folder, ignore */ }
  }
}



// Create + start the app container on an existing deployment, then health check it
async function launchApp(id, d, image) {
  const n = names(d.name);
  const dbName = d.name.replace(/-/g, '_');

  await ensureImage(image);
  const info = await docker.getImage(image).inspect();
  const exposed = Object.keys(info.Config.ExposedPorts || {});
  const internal = exposed.length ? exposed[0] : '80/tcp';

  const c = await docker.createContainer({
    name: n.app,
    Image: image,
    Env: [`DATABASE_URL=postgres://postgres:${d.db_password}@${n.db}:5432/${dbName}`],
    ExposedPorts: { [internal]: {} },
    HostConfig: {
      NetworkMode: n.net,
      PortBindings: { [internal]: [{ HostPort: String(d.app_port) }] },
    },
  });
  try {
    await c.start();
    await db.query('UPDATE deployments SET app_container_id = $1 WHERE id = $2', [c.id, id]);
    await addLog(id, `App container started (${c.id.slice(0, 12)})`);
    await healthCheck(id, d.app_port);
  } catch (e) {
    await removeContainer(n.app).catch(() => {}); // don't leave a broken container behind
    throw e;
  }
}

// Swap the app image, keep the database. Used for updates AND manual rollbacks.
async function redeployApp(id, newImage, label = 'Update', build = false) {  const { rows } = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
  const d = rows[0];
  if (!d) return;
  const n = names(d.name);
  let version = null;

  try {
       version = await startVersion(id, newImage);
    await addLog(id, `${label} started (version ${version.version})`);
    if (build) {
      newImage = await buildFromRepo(id, d, version.version);
      await db.query('UPDATE deployment_versions SET image = $1 WHERE id = $2', [newImage, version.id]);
    }

    try { await docker.getContainer(n.db).start(); }       // DB may be stopped
    catch (e) { if (e.statusCode !== 304) throw e; }

    await addLog(id, 'Replacing app container (database is kept)');
    await removeContainer(n.app);
    await launchApp(id, d, newImage);

    await db.query('UPDATE deployments SET app_image = $1 WHERE id = $2', [newImage, id]);
    await setStatus(id, 'running');
    await finishVersion(version.id, 'success');
    await addLog(id, `${label} complete: now running ${newImage}`);
  } catch (err) {
    if (version) await finishVersion(version.id, 'failed');
    await addLog(id, `${label} failed: ${err.message}`, 'error');

    // AUTOMATIC ROLLBACK to the last successful version
    const last = await db.query(
      `SELECT image FROM deployment_versions
       WHERE deployment_id = $1 AND status = 'success' ORDER BY version DESC LIMIT 1`,
      [id]
    );
    if (last.rows.length === 0) {
      await db.query("UPDATE deployments SET status = 'failed', updated_at = NOW() WHERE id = $1", [id]);
      return addLog(id, 'No earlier successful version to roll back to', 'error');
    }

    const oldImage = last.rows[0].image;
    let rb = null;
    try {
      await addLog(id, `Rolling back to ${oldImage}...`, 'warn');
      rb = await startVersion(id, oldImage);
      await removeContainer(n.app);
      await launchApp(id, d, oldImage);
      await db.query('UPDATE deployments SET app_image = $1 WHERE id = $2', [oldImage, id]);
      await setStatus(id, 'running');
      await finishVersion(rb.id, 'success');
      await addLog(id, `Rollback complete: running ${oldImage} again`, 'warn');
    } catch (e2) {
      if (rb) await finishVersion(rb.id, 'failed');
      await db.query("UPDATE deployments SET status = 'failed', updated_at = NOW() WHERE id = $1", [id]);
      await addLog(id, `Rollback failed: ${e2.message}`, 'error');
    }
  }
}



function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '0.0.0.0');
  });
}

// Pick a port that is not used by another deployment AND is free on this machine
async function allocatePort(start, end) {
  const used = await db.query(
    `SELECT app_port AS p FROM deployments WHERE app_port IS NOT NULL
     UNION SELECT db_port FROM deployments WHERE db_port IS NOT NULL`
  );
  const usedSet = new Set(used.rows.map((r) => r.p));
  for (let p = start; p <= end; p++) {
    if (!usedSet.has(p) && (await isPortFree(p))) return p;
  }
  throw new Error(`No free port in range ${start}-${end}`);
}

const names = (base) => ({ app: `${base}-app`, db: `${base}-db`, net: `${base}-net` });

async function removeContainer(name) {
  try {
    await docker.getContainer(name).remove({ force: true });
  } catch (e) {
    if (e.statusCode !== 404) throw e;
  }
}

async function removeNetwork(name) {
  try {
    await docker.getNetwork(name).remove();
  } catch (e) {
    if (e.statusCode !== 404) throw e;
  }
}

// Remove everything Docker-side that belongs to a deployment
async function teardown(base) {
  const n = names(base);
  await removeContainer(n.app);
  await removeContainer(n.db);
  await removeNetwork(n.net);
}

async function deploy(id) {
  const { rows } = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
  const d = rows[0];
  if (!d) return;
  const n = names(d.name);
  const password = crypto.randomBytes(12).toString('hex');
   const dbName = d.name.replace(/-/g, '_');
  let version = null;

  try {
    version = await startVersion(id, d.app_image);
    await addLog(id, `Deployment started (version ${version.version}, image ${d.app_image})`);
    await teardown(d.name); // clear leftovers from any earlier interrupted attempt
     
    if (d.repo_url) {
      const tag = await buildFromRepo(id, d, version.version);
      d.app_image = tag; // the rest of deploy() now uses the built image
      await db.query('UPDATE deployment_versions SET image = $1 WHERE id = $2', [tag, version.id]);
      await db.query('UPDATE deployments SET app_image = $1 WHERE id = $2', [tag, id]);
    }
    
    const appPort = await allocatePort(8001, 8999);
    const dbPort = await allocatePort(5501, 5999);
    await db.query(
      'UPDATE deployments SET app_port = $1, db_port = $2, db_password = $3 WHERE id = $4',
      [appPort, dbPort, password, id]
    );
    await addLog(id, `Assigned ports: app=${appPort}, db=${dbPort}`);

    await addLog(id, `Creating private network ${n.net}`);
    await docker.createNetwork({ Name: n.net });

    await addLog(id, `Pulling image ${DB_IMAGE} (first time can take a minute)...`);
    await ensureImage(DB_IMAGE);
    const dbContainer = await docker.createContainer({
      name: n.db,
      Image: DB_IMAGE,
      Env: [`POSTGRES_PASSWORD=${password}`, `POSTGRES_DB=${dbName}`],
      ExposedPorts: { '5432/tcp': {} },
      HostConfig: {
        NetworkMode: n.net,
        PortBindings: { '5432/tcp': [{ HostPort: String(dbPort) }] },
      },
    });
    await dbContainer.start();
    await db.query('UPDATE deployments SET db_container_id = $1 WHERE id = $2', [dbContainer.id, id]);
    await addLog(id, `Database container started (${dbContainer.id.slice(0, 12)})`);

    await addLog(id, `Pulling image ${d.app_image}...`);
    await ensureImage(d.app_image);
    const info = await docker.getImage(d.app_image).inspect();
const exposed = Object.keys(info.Config.ExposedPorts || {});
const internal = exposed.length ? exposed[0] : '80/tcp'; // e.g. "8080/tcp"

const appContainer = await docker.createContainer({
  name: n.app,
  Image: d.app_image,
  Env: [`DATABASE_URL=postgres://postgres:${password}@${n.db}:5432/${dbName}`],
  ExposedPorts: { [internal]: {} },
  HostConfig: {
    NetworkMode: n.net,
    PortBindings: { [internal]: [{ HostPort: String(appPort) }] },
  },
}); 
   
    await appContainer.start();
    await db.query('UPDATE deployments SET app_container_id = $1 WHERE id = $2', [appContainer.id, id]);
   await addLog(id, `App container started (${appContainer.id.slice(0, 12)})`);

    await addLog(id, 'Running health check...');
    await healthCheck(id, appPort);

     await setStatus(id, 'running');
         await finishVersion(version.id, 'success');
    await addLog(id, `Live at http://localhost:${appPort}`);
  } catch (err) {
    if (version) await finishVersion(version.id, 'failed');
    await addLog(id, `Deploy failed: ${err.message}`, 'error');
    await teardown(d.name).catch((e) => addLog(id, `Cleanup problem: ${e.message}`, 'warn'));
    // free the ports and container ids so a retry starts clean
    await db.query(
      `UPDATE deployments SET status = 'failed', app_port = NULL, db_port = NULL,
       app_container_id = NULL, db_container_id = NULL, updated_at = NOW() WHERE id = $1`,
      [id]
    );
    await addLog(id, 'Status changed to "failed"', 'error');
  }
}

async function controlContainers(base, action) {
  const n = names(base);
  // 304 = already in that state, 404 = container missing; both are fine to skip
  for (const name of [n.app, n.db]) {
    try {
      await docker.getContainer(name)[action]();
    } catch (e) {
      if (e.statusCode !== 304 && e.statusCode !== 404) throw e;
    }
  }
}

async function stop(id, base) {
  await addLog(id, 'Stopping containers...');
  await controlContainers(base, 'stop');
  await setStatus(id, 'stopped');
}

async function start(id, base) {
  await addLog(id, 'Starting containers...');
  await controlContainers(base, 'start');
  await setStatus(id, 'running');
}

module.exports = { deploy, redeployApp, stop, start, teardown, addLog };