const Docker = require('dockerode');
const crypto = require('crypto');
const net = require('net');
const db = require('./db');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const classifyDeploymentError = require('./classifier');
const createNodeDockerfile = require('./auto-dockerfile');

const docker = new Docker(); // auto-connects to Docker Desktop on Windows
const DB_IMAGE = 'postgres:16-alpine';
const temporaryPorts = new Set();

// Container and network names are derived from the deployment name, so they are always known
const names = (base) => ({ app: `${base}-app`, db: `${base}-db`, net: `${base}-net` });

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

async function ensureImage(image) {
  try {
    await docker.getImage(image).inspect(); // already on this PC
  } catch (e) {
    if (e.statusCode !== 404) throw e;
    await pullImage(image);                 // only download if missing
  }
}

// ---------- version records ----------
async function startVersion(id, image, commitSha = null) {
  const r = await db.query(
    `INSERT INTO deployment_versions (deployment_id, version, image, commit_sha)
     VALUES ($1, COALESCE((SELECT MAX(version) FROM deployment_versions WHERE deployment_id = $1), 0) + 1, $2, $3)
     RETURNING id, version`,
    [id, image, commitSha]
  );
  return r.rows[0];
}

// The new version passed its health check: record it and make it the active one
async function markHealthy(id, version, image) {
  await db.query(
    `UPDATE deployment_versions SET status = 'healthy', finished_at = NOW(), promoted_at = NOW() WHERE id = $1`,
    [version.id]
  );
  await db.query(
    `UPDATE deployments SET app_image = $1, active_version = $2, last_healthy_version = $2, updated_at = NOW()
     WHERE id = $3`,
    [image, version.version, id]
  );
}

async function markStaged(versionId, image) {
  await db.query(
    `UPDATE deployment_versions SET status = 'staged', image = $1 WHERE id = $2`,
    [image, versionId]
  );
}

async function markFailed(versionId, err, fallbackStage, status = 'failed') {
  const tail = String(err.logTail || err.message || '').slice(-4000);
  const stage = String(err.stage || fallbackStage || '').slice(0, 20) || null;
  const category = classifyDeploymentError(err, stage);
  await db.query(
    `UPDATE deployment_versions
        SET status = $1, finished_at = NOW(), promoted_at = NULL,
            failed_stage = $2, error_category = $3, exit_code = $4, log_tail = $5
      WHERE id = $6`,
    [status, stage, category, Number.isInteger(err.exitCode) ? err.exitCode : null, tail, versionId]
  );
}

// ---------- small helpers ----------
const lastLines = (t, n = 6) => String(t).trim().split('\n').slice(-n).join(' | ').slice(0, 600);
const tailLines = (t, n = 40) => String(t).trim().split(/\r?\n/).slice(-n).join('\n');

// Error that remembers where it happened (stage), the process exit code, and its output
function stageError(message, stage, cause) {
  const err = new Error(message);
  err.stage = stage;
  err.exitCode = cause && typeof cause.code === 'number' ? cause.code : null;
  err.logTail = tailLines((cause && (cause.output || cause.message)) || message);
  if (cause && cause.crashed === true) err.crashed = true;
  return err;
}

// Docker log streams carry an 8-byte header per frame; remove it to get plain text
function demux(buf) {
  if (!Buffer.isBuffer(buf)) return String(buf);
  let out = '';
  let i = 0;
  while (i + 8 <= buf.length) {
    if (![0, 1, 2].includes(buf[i]) || buf[i + 1] !== 0 || buf[i + 2] !== 0 || buf[i + 3] !== 0) {
      return buf.toString('utf8'); // not framed (TTY container)
    }
    const len = buf.readUInt32BE(i + 4);
    out += buf.slice(i + 8, i + 8 + len).toString('utf8');
    i += 8 + len;
  }
  return out;
}

// After a failed start: did the container crash (exit code) and what did it print?
async function containerFailureInfo(name) {
  const info = {};
  try {
    const c = docker.getContainer(name);
    const st = (await c.inspect()).State;
    if (!st.Running) info.exitCode = st.ExitCode;
    const buf = await c.logs({ stdout: true, stderr: true, tail: 40 });
    info.logTail = demux(buf).trim();
  } catch { /* container may already be gone */ }
  return info;
}

async function appRunState(name) {
  try {
    const st = (await docker.getContainer(name).inspect()).State;
    return st.Running ? 'running' : 'stopped';
  } catch (e) {
    if (e.statusCode === 404) return null;
    throw e;
  }
}

async function appContainerImage(name) {
  try {
    const info = await docker.getContainer(name).inspect();
    return { image: info.Config.Image, running: info.State.Running };
  } catch (error) {
    if (error.statusCode === 404) return null;
    throw error;
  }
}

async function healthCheck(id, port, containerName, timeoutMs = 30000) {
  const url = `http://localhost:${port}`;
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt++;
    // fail fast if the app crashed instead of waiting the full 30 seconds
    if (containerName) {
      try {
        const st = (await docker.getContainer(containerName).inspect()).State;
        if (!st.Running) {
          throw Object.assign(new Error(`Candidate container stopped unexpectedly (exit code ${st.ExitCode})`), {
            stage: 'health', crashed: true, exitCode: st.ExitCode,
          });
        }
      } catch (e) {
        if (e.crashed) throw e;
      }
    }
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
  throw stageError(`Health check failed: ${url} did not respond within ${timeoutMs / 1000}s`, 'health');
}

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

// Clone the repo, remember the commit, generate a Node Dockerfile when supported, then build.
// Returns the image tag. Errors carry their stage ('clone' or 'build').
async function buildFromRepo(id, d, version) {
  const tag = `${d.name}:v${version.version}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${d.name}-`));
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  try {
    await addLog(id, `Cloning ${d.repo_url} ...`);
    try {
      await run('git', ['clone', '--depth', '1', '--', d.repo_url, dir], { env: gitEnv, timeout: 120000 });
    } catch (e) {
      throw stageError(`git clone failed: ${lastLines(e.output || e.message)}`, 'clone', e);
    }
    const out = await run('git', ['-C', dir, 'rev-parse', 'HEAD']);
    const sha = (out.match(/[0-9a-f]{40}/) || [null])[0];
    if (sha) {
      await db.query('UPDATE deployment_versions SET commit_sha = $1 WHERE id = $2', [sha, version.id]);
      await addLog(id, `Cloned commit ${sha.slice(0, 7)}`);
    }

    const dockerfilePath = path.join(dir, 'Dockerfile');
    if (!fs.existsSync(dockerfilePath)) {
      const generated = createNodeDockerfile(dir);
      if (!generated) {
        throw stageError(
          'No root Dockerfile found and this project is not a supported npm-based Node.js app. Add a Dockerfile or an npm start script.',
          'clone',
          null
        );
      }
      fs.writeFileSync(dockerfilePath, generated, 'utf8');
      await addLog(id, 'No Dockerfile found. Generated one for this npm-based Node.js project.');
    } else {
      await addLog(id, 'Dockerfile found in the repository root.');
    }
    await addLog(id, `Building image ${tag} (first build can take a few minutes)...`);
    try {
      await run('docker', ['build', '-t', tag, dir], { timeout: 600000 });
    } catch (e) {
      throw stageError(`docker build failed: ${lastLines(e.output || e.message)}`, 'build', e);
    }
    await addLog(id, `Image ${tag} built${sha ? ' from commit ' + sha.slice(0, 7) : ''}`);
    return tag;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp folder, ignore */ }
  }
}

// ---------- containers ----------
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

// Remove everything Docker-side that belongs to a deployment (missing pieces are fine)
async function teardown(base) {
  const n = names(base);
  await removeContainer(n.app);
  await removeContainer(n.db);
  const prefix = `${base}-cand-v`;
  const rows = await docker.listContainers({ all: true });
  for (const row of rows) {
    if (row.Names.some((name) => {
      const clean = name.replace(/^\//, '');
      return clean.startsWith(prefix) && /^\d+$/.test(clean.slice(prefix.length));
    })) {
      await removeContainer(row.Id);
    }
  }
  await removeNetwork(n.net);
}

async function imageInternalPort(image) {
  const imgInfo = await docker.getImage(image).inspect();
  const exposed = Object.keys(imgInfo.Config.ExposedPorts || {}).find((port) => /^\d+\/tcp$/.test(port));
  if (!exposed) {
    throw stageError('The Docker image must declare its HTTP port with an EXPOSE instruction.', 'build');
  }
  return exposed;
}

// Create + start the app container on an existing deployment, then health check it.
// On failure the container is removed, and the error carries stage, exit code and container output.
async function launchApp(id, d, image) {
  const n = names(d.name);
  const dbName = d.name.replace(/-/g, '_');
  try {
    await ensureImage(image);
    const internal = await imageInternalPort(image);

    const c = await docker.createContainer({
      name: n.app,
      Image: image,
      Env: [`DATABASE_URL=postgres://postgres:${d.db_password}@${n.db}:5432/${dbName}`],
      ExposedPorts: { [internal]: {} },
      HostConfig: {
        NetworkMode: n.net,
        PortBindings: { [internal]: [{ HostIp: '127.0.0.1', HostPort: String(d.app_port) }] },
      },
    });
    await c.start();
    await db.query('UPDATE deployments SET app_container_id = $1 WHERE id = $2', [c.id, id]);
    await addLog(id, `App container started (${c.id.slice(0, 12)})`);
    await healthCheck(id, d.app_port, n.app);
  } catch (e) {
    const info = await containerFailureInfo(n.app);
    await removeContainer(n.app).catch(() => {}); // don't leave a broken container behind
    e.stage = e.stage || 'health';
    if (Number.isInteger(info.exitCode)) e.exitCode = info.exitCode;
    if (info.logTail) e.logTail = `${e.message}\n--- container output ---\n${info.logTail}`;
    throw e;
  }
}

async function launchCandidate(id, d, image, version) {
  const n = names(d.name);
  const candidateName = `${d.name}-cand-v${version.version}`;
  const internal = await imageInternalPort(image);
  const hostPort = await allocateTemporaryPort();
  const dbName = d.name.replace(/-/g, '_');
  let created = false;
  try {
    const candidate = await docker.createContainer({
      name: candidateName,
      Image: image,
      Env: [`DATABASE_URL=postgres://postgres:${d.db_password}@${n.db}:5432/${dbName}`],
      ExposedPorts: { [internal]: {} },
      HostConfig: {
        NetworkMode: n.net,
        PortBindings: { [internal]: [{ HostIp: '127.0.0.1', HostPort: String(hostPort) }] },
      },
      Labels: { 'deploy-portal.candidate': 'true', 'deploy-portal.deployment': d.name },
    });
    created = true;
    await candidate.start();
    await addLog(id, `Candidate app container started (v${version.version}) on temporary port ${hostPort}`);
    await healthCheck(id, hostPort, candidateName);
    return { name: candidateName, hostPort, created };
  } catch (error) {
    const err = error.stage ? error : stageError(error.message, 'health', error);
    err.candidateName = candidateName;
    err.candidateCreated = created;
    err.candidatePort = hostPort;
    if (created) {
      const info = await containerFailureInfo(candidateName);
      if (Number.isInteger(info.exitCode) && info.exitCode !== 0) {
        err.exitCode = info.exitCode;
        err.crashed = true;
      }
      if (info.logTail) err.logTail = `${err.message}\n--- candidate output ---\n${info.logTail}`;
    }
    throw err;
  }
}

async function stopCandidate(name) {
  try {
    const candidate = docker.getContainer(name);
    const info = await candidate.inspect();
    if (info.State.Running) {
      try { await candidate.stop({ t: 5 }); }
      catch (error) {
        if (error.statusCode !== 304) throw error;
      }
    }
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
}

async function retainCandidateFailure(id, deployment, version, err, created) {
  const candidateName = err.candidateName || `${deployment.name}-cand-v${version.version}`;
  if (created) {
    try {
      await stopCandidate(candidateName);
      await addLog(id, `Failed candidate ${candidateName} retained in stopped state`, 'warn');
    } catch (stopError) {
      console.error(`Could not stop failed candidate ${candidateName}:`, stopError);
      await addLog(id, `Could not stop failed candidate ${candidateName}: ${stopError.message}`, 'error');
    }
  }
  await markFailed(version.id, err, err.stage || 'health', created ? 'quarantined' : 'failed');

  if (created) await pruneQuarantinedCandidates(id, deployment);
}

async function pruneQuarantinedCandidates(id, deployment) {
  const quarantined = await db.query(
    `SELECT version FROM deployment_versions
     WHERE deployment_id = $1 AND status = 'quarantined'
     ORDER BY version DESC`,
    [id]
  );
  for (const old of quarantined.rows.slice(3)) {
    const oldName = `${deployment.name}-cand-v${old.version}`;
    await removeContainer(oldName);
    await addLog(id, `Pruned older quarantined candidate ${oldName}`);
  }
}

async function promoteCandidate(id, deployment, image, version, candidate, label, previousStatus) {
  const n = names(deployment.name);
  const hadPrevious = deployment.active_version !== null && deployment.active_version !== undefined;
  const previousImage = hadPrevious ? deployment.app_image : null;
  let oldRemoved = false;

  try {
    await addLog(id, `Candidate v${version.version} passed health checks; promoting to the app port`);
    await removeContainer(n.app);
    oldRemoved = true;
    await launchApp(id, deployment, image);
    await markHealthy(id, version, image);
    await setStatus(id, 'running');
    try { await removeContainer(candidate.name); }
    catch (error) {
      console.error(`Could not remove promoted candidate ${candidate.name}:`, error);
      await addLog(id, `Could not remove promoted candidate ${candidate.name}: ${error.message}`, 'warn');
    }
    await addLog(id, `${label} complete: now running ${image}`);
    await addLog(id, `Live at http://localhost:${deployment.app_port}`);
  } catch (error) {
    error.stage = 'promote';
    if (oldRemoved && previousImage) {
      await removeContainer(n.app).catch((cleanupError) => {
        console.error(`Could not remove failed promoted app ${n.app}:`, cleanupError);
      });
      try {
        await addLog(id, `Promotion failed; restoring the previous release ${previousImage}`, 'warn');
        await launchApp(id, deployment, previousImage);
        if (previousStatus === 'stopped') {
          await docker.getContainer(n.app).stop({ t: 5 });
        }
        await db.query(
          `UPDATE deployments SET app_image = $1, active_version = $2,
             last_healthy_version = $3, updated_at = NOW() WHERE id = $4`,
          [previousImage, deployment.active_version, deployment.last_healthy_version, id]
        );
        await setStatus(id, previousStatus === 'stopped' ? 'stopped' : 'running');
        await addLog(id, 'Previous release was restored after promotion failed', 'warn');
      } catch (restoreError) {
        console.error(`Could not restore ${n.app}:`, restoreError);
        await db.query("UPDATE deployments SET status = 'failed', updated_at = NOW() WHERE id = $1", [id]);
        await addLog(id, `Previous release restore failed: ${restoreError.message}`, 'error');
      }
    } else if (oldRemoved) {
      await removeContainer(n.app).catch((cleanupError) => {
        console.error(`Could not remove failed first promoted app ${n.app}:`, cleanupError);
      });
      await db.query(
        `UPDATE deployments SET app_image = $1, active_version = $2,
           last_healthy_version = $3, app_container_id = NULL, updated_at = NOW() WHERE id = $4`,
        [deployment.app_image, deployment.active_version, deployment.last_healthy_version, id]
      ).catch((dbError) => console.error(`Could not restore initial deployment metadata ${id}:`, dbError));
    }
    throw error;
  }
}

// Build/pull -> stage -> run isolated candidate -> health gate -> promote.
async function swapApp(id, {
  label, image = null, commitSha = null, isRollback = false, previousStatus = null,
}) {
  const { rows } = await db.query('SELECT * FROM deployments WHERE id = $1', [id]);
  const deployment = rows[0];
  if (!deployment) return;
  const fromRepo = !isRollback && !!deployment.repo_url;
  let target = image || deployment.app_image;
  let version;
  let candidate;
  let candidatePort = null;
  let stage = isRollback ? 'provision' : 'clone';
  const hasPreviousVersion = deployment.active_version !== null && deployment.active_version !== undefined;

  try {
    version = await startVersion(id, target, commitSha);
    await addLog(id, `${label} started (version ${version.version})`);
    if (fromRepo) {
      stage = 'build';
      target = await buildFromRepo(id, deployment, version);
      await db.query('UPDATE deployment_versions SET image = $1 WHERE id = $2', [target, version.id]);
    } else if (!isRollback) {
      await addLog(id, `Pulling the latest ${target} ...`);
      try { await ensureImage(target); }
      catch (error) { throw stageError(`Could not pull ${target}: ${error.message}`, 'clone', error); }
    }

    stage = 'provision';
    await ensureDeploymentDatabase(id, deployment);
    await addLog(id, `Assigned ports: app ${deployment.app_port}, database ${deployment.db_port}`);
    await markStaged(version.id, target);
    stage = 'health';
    candidate = await launchCandidate(id, deployment, target, version);
    candidatePort = candidate.hostPort;
    if (hasPreviousVersion || isRollback) {
      stage = 'promote';
    }
    await promoteCandidate(id, deployment, target, version, candidate, label, previousStatus || deployment.status);
  } catch (error) {
    const err = error.stage ? error : stageError(error.message, stage, error);
    if (Number.isInteger(err.candidatePort)) candidatePort = err.candidatePort;
    await addLog(id, `${label} failed at ${err.stage || stage}: ${err.message}`, 'error');
    if (version) {
      try {
        await retainCandidateFailure(id, deployment, version, err, !!err.candidateCreated || !!candidate);
      } catch (metadataError) {
        console.error(`Could not save failure details for deployment ${id}:`, metadataError);
        await addLog(id, `Could not save candidate failure details: ${metadataError.message}`, 'error');
      }
    }
    const currentState = await appRunState(names(deployment.name).app).catch((stateError) => {
      console.error(`Could not inspect previous app state for deployment ${id}:`, stateError);
      return null;
    });
    if (currentState && deployment.active_version !== null && deployment.active_version !== undefined) {
      await setStatus(id, currentState);
      await addLog(id, `The previous ${currentState} release remains active`, 'warn');
    } else {
      if (currentState) await removeContainer(names(deployment.name).app);
      await db.query("UPDATE deployments SET status = 'failed', updated_at = NOW() WHERE id = $1", [id]);
      if (currentState) {
        await db.query('UPDATE deployments SET app_container_id = NULL WHERE id = $1', [id]);
      }
      await addLog(id, 'No earlier healthy version to roll back to', 'error');
    }
  } finally {
    if (candidatePort !== null) temporaryPorts.delete(candidatePort);
  }
}

const redeploy = (id, previousStatus) => swapApp(id, { label: 'Redeploy', previousStatus });
const rollbackTo = (id, image, commitSha, versionNo, previousStatus) =>
  swapApp(id, { label: `Rollback to v${versionNo}`, image, commitSha, isRollback: true, previousStatus });

// ---------- ports ----------
function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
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

async function allocateTemporaryPort() {
  const used = await db.query(
    `SELECT app_port AS p FROM deployments WHERE app_port IS NOT NULL
     UNION SELECT db_port FROM deployments WHERE db_port IS NOT NULL`
  );
  const usedSet = new Set(used.rows.map((r) => Number(r.p)));
  for (let port = 18000; port <= 18999; port++) {
    if (usedSet.has(port) || temporaryPorts.has(port)) continue;
    if (await isPortFree(port)) {
      temporaryPorts.add(port);
      return port;
    }
  }
  throw stageError('No free temporary candidate port is available.', 'provision');
}

async function ensureDeploymentDatabase(id, deployment) {
  const n = names(deployment.name);
  const dbName = deployment.name.replace(/-/g, '_');
  const password = deployment.db_password || crypto.randomBytes(12).toString('hex');
  const appPort = deployment.app_port || await allocatePort(8001, 8999);
  const dbPort = deployment.db_port || await allocatePort(5501, 5999);

  await db.query(
    'UPDATE deployments SET app_port = $1, db_port = $2, db_password = $3 WHERE id = $4',
    [appPort, dbPort, password, id]
  );
  Object.assign(deployment, { app_port: appPort, db_port: dbPort, db_password: password });

  try {
    await docker.getNetwork(n.net).inspect();
  } catch (error) {
    if (error.statusCode !== 404) throw stageError(`Could not inspect deployment network: ${error.message}`, 'provision', error);
    try { await docker.createNetwork({ Name: n.net }); }
    catch (createError) {
      if (createError.statusCode !== 409) {
        throw stageError(`Could not create deployment network: ${createError.message}`, 'provision', createError);
      }
    }
  }

  try {
    const container = docker.getContainer(n.db);
    const info = await container.inspect();
    if (!info.State.Running) {
      try { await container.start(); }
      catch (error) {
        if (error.statusCode !== 304) throw error;
      }
    }
    await db.query('UPDATE deployments SET db_container_id = $1 WHERE id = $2', [info.Id, id]);
    return deployment;
  } catch (error) {
    if (error.statusCode !== 404) throw stageError(`Could not inspect deployment database: ${error.message}`, 'provision', error);
  }

  try {
    await ensureImage(DB_IMAGE);
    const container = await docker.createContainer({
      name: n.db,
      Image: DB_IMAGE,
      Env: [`POSTGRES_PASSWORD=${password}`, `POSTGRES_DB=${dbName}`],
      ExposedPorts: { '5432/tcp': {} },
      HostConfig: {
        NetworkMode: n.net,
        PortBindings: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: String(dbPort) }] },
      },
    });
    await container.start();
    await db.query('UPDATE deployments SET db_container_id = $1 WHERE id = $2', [container.id, id]);
    await addLog(id, `Database container started (${container.id.slice(0, 12)})`);
    return deployment;
  } catch (error) {
    throw stageError(`Could not start deployment database: ${error.message}`, 'provision', error);
  }
}

const deploy = (id, previousStatus) => swapApp(id, { label: 'Deployment', previousStatus });

async function recoverInterruptedDeployments() {
  const interrupted = await db.query("SELECT * FROM deployments WHERE status = 'deploying'");
  for (const deployment of interrupted.rows) {
    const n = names(deployment.name);
    try {
      const versions = await db.query(
        `SELECT id, version FROM deployment_versions
         WHERE deployment_id = $1
           AND (status IN ('in_progress','staged')
                OR (status = 'healthy' AND version > COALESCE($2, 0)))
         ORDER BY version`,
        [deployment.id, deployment.active_version]
      );
      for (const version of versions.rows) {
        const candidateName = `${deployment.name}-cand-v${version.version}`;
        let candidateExists = false;
        try {
          await docker.getContainer(candidateName).inspect();
          candidateExists = true;
          await stopCandidate(candidateName);
        } catch (error) {
          if (error.statusCode !== 404) throw error;
        }
        const interruptedError = new Error('Server restarted before this release was promoted.');
        await markFailed(version.id, interruptedError, null, candidateExists ? 'quarantined' : 'failed');
        await addLog(
          deployment.id,
          `Interrupted version v${version.version} marked ${candidateExists ? 'quarantined' : 'failed'} during startup recovery`,
          'warn'
        );
      }

      const app = await appContainerImage(n.app);
      if (deployment.active_version !== null && deployment.active_version !== undefined) {
        if (app && app.image === deployment.app_image) {
          await setStatus(deployment.id, app.running ? 'running' : 'stopped');
          await addLog(deployment.id, 'Recovered the previously active release', 'warn');
        } else {
          await removeContainer(n.app);
          await ensureDeploymentDatabase(deployment.id, deployment);
          await launchApp(deployment.id, deployment, deployment.app_image);
          await setStatus(deployment.id, 'running');
          await addLog(deployment.id, 'Restored the recorded active release after an interrupted promotion', 'warn');
        }
      } else {
        if (app) await removeContainer(n.app);
        await db.query(
          `UPDATE deployments SET status = 'failed', app_container_id = NULL, updated_at = NOW()
           WHERE id = $1`,
          [deployment.id]
        );
        await addLog(deployment.id, 'Initial deployment was interrupted before any release became active', 'warn');
      }

      await pruneQuarantinedCandidates(deployment.id, deployment);
    } catch (error) {
      console.error(`Could not recover interrupted deployment ${deployment.id}:`, error);
      await addLog(deployment.id, `Startup recovery failed: ${error.message}`, 'error');
    }
  }
  if (interrupted.rowCount) console.log(`Recovered ${interrupted.rowCount} interrupted deployment(s)`);
}

// ---------- stop / start ----------
// 304 = already in that state, 404 = container missing. Returns the names that were missing.
async function controlContainers(base, action) {
  const n = names(base);
  const order = action === 'start' ? [n.db, n.app] : [n.app, n.db]; // database first on start
  const missing = [];
  for (const name of order) {
    try {
      await docker.getContainer(name)[action]();
    } catch (e) {
      if (e.statusCode === 404) missing.push(name);
      else if (e.statusCode !== 304) throw e;
    }
  }
  return missing;
}

async function stop(id, base) {
  await addLog(id, 'Stopping containers...');
  const missing = await controlContainers(base, 'stop');
  if (missing.length) await addLog(id, `Already gone: ${missing.join(', ')}`, 'warn');
  await setStatus(id, 'stopped');
}

async function start(id, base) {
  await addLog(id, 'Starting containers...');
  const missing = await controlContainers(base, 'start');
  if (missing.length) {
    await addLog(id, `Missing container(s): ${missing.join(', ')}`, 'error');
    const err = new Error(missing.includes(`${base}-db`)
      ? 'The database container is missing. Delete this deployment and create it again.'
      : 'The app container is missing. Click Redeploy to recreate it.');
    err.conflict = true;
    throw err; // status stays "stopped"
  }
  await setStatus(id, 'running');
}

module.exports = {
  deploy,
  redeploy,
  rollbackTo,
  stop,
  start,
  teardown,
  addLog,
  recoverInterruptedDeployments,
};