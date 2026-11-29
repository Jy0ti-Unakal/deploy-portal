const API = '/api';
let selectedLogId = null;

const $ = (id) => document.getElementById(id);

// Prevent HTML injection: never put raw user text into innerHTML
function esc(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function checkHealth() {
  const badge = $('api-status');
  try {
    await api('/health');
    badge.textContent = 'API online';
    badge.className = 'badge running';
  } catch {
    badge.textContent = 'API offline';
    badge.className = 'badge failed';
  }
}

function actionButtons(d) {
  const b = [];
  if (d.status === 'pending' || d.status === 'failed') {
    b.push(`<button onclick="act(${d.id}, 'deploy')">Deploy</button>`);
  }
  if (d.status === 'running') {
    b.push(`<a href="http://localhost:${d.app_port}" target="_blank"><button class="secondary">Open</button></a>`);
    b.push(`<button class="secondary" onclick="act(${d.id}, 'stop')">Stop</button>`);
  }
  if (d.status === 'stopped') {
    b.push(`<button onclick="act(${d.id}, 'start')">Start</button>`);
  }
    if (d.status === 'running' || d.status === 'stopped') {
    b.push(`<button class="secondary" onclick="updateImage(${d.id}, '${esc(d.name)}')">Update</button>`);
  }
  if (d.repo_url && (d.status === 'running' || d.status === 'stopped')) {
  b.push(`<button class="secondary" onclick="act(${d.id}, 'rebuild')">Rebuild</button>`);
  }
 
  b.push(`<button class="secondary" onclick="showLogs(${d.id}, '${esc(d.name)}')">Logs</button>`);
  if (d.status !== 'deploying') {
    b.push(`<button class="danger" onclick="removeDeployment(${d.id})">Delete</button>`);
  }
  return b.join('');
}

async function act(id, action) {
  try {
    await api(`/deployments/${id}/${action}`, { method: 'POST' });
  } catch (err) {
    alert(err.message);
  }
  showLogs(id, document.querySelector(`[data-name-${id}]`)?.dataset[`name${id}`] || '');
  loadDeployments();
}


async function loadDeployments() {
  try {
    const rows = await api('/deployments');
    $('loading').hidden = true;
    $('deployments-table').hidden = rows.length === 0;
    $('empty').hidden = rows.length !== 0;

    $('deployments-body').innerHTML = rows.map((d) => `
           <tr>
        <td>${d.id}</td>
        <td data-name-${d.id} data-name${d.id}="${esc(d.name)}">${esc(d.name)}</td>
        <td><span class="badge env-${esc(d.environment)}">${esc(d.environment)}</span></td>
        <td>${esc(d.app_image)}${d.repo_url ? '<br><small>from repo</small>' : ''}</td>
        <td><span class="badge ${esc(d.status)}">${esc(d.status)}</span></td>
        <td>${d.app_port ? `app :${d.app_port}<br>db :${d.db_port}` : '-'}</td>
        <td>${new Date(d.created_at).toLocaleString()}</td>
        <td class="actions">${actionButtons(d)}</td>
      </tr>`).join('');
  } catch (err) {
    $('loading').hidden = false;
    $('loading').textContent = 'Failed to load: ' + err.message;
  }
}

async function loadLogs() {
  if (selectedLogId === null) return;
  try {
    const logs = await api(`/deployments/${selectedLogId}/logs`);
    const box = $('log-box');
    box.textContent = logs
      .map((l) => `[${new Date(l.created_at).toLocaleTimeString()}] ${l.level.toUpperCase()}  ${l.message}`)
      .join('\n') || 'No logs yet.';
    box.scrollTop = box.scrollHeight;
  } catch {
    // deployment may have been deleted
    selectedLogId = null;
    $('log-box').textContent = 'Select a deployment and click "Logs".';
    $('log-title').textContent = '';
  }
}

function showLogs(id, name) {
  selectedLogId = id;
  $('log-title').textContent = `— ${name}`;
  loadLogs();
}

async function loadVersions() {
  if (selectedLogId === null) return;
  try {
    const cur = await api(`/deployments/${selectedLogId}`);
    const rows = await api(`/deployments/${selectedLogId}/versions`);
    $('ver-empty').hidden = rows.length > 0;
    $('ver-empty').textContent = 'No versions yet. Click Deploy.';
    $('ver-table').hidden = rows.length === 0;
    $('ver-body').innerHTML = rows.map((v) => {
      let action = '';
      if (v.status === 'success') {
        action = v.image === cur.app_image
          ? '<span class="badge running">current</span>'
          : `<button class="secondary" onclick="rollbackTo(${selectedLogId}, ${v.version})">Rollback</button>`;
      }
      return `
      <tr>
        <td>v${v.version}</td>
        <td>${esc(v.image)}</td>
        <td><span class="badge ${v.status === 'success' ? 'running' : v.status === 'failed' ? 'failed' : 'deploying'}">${esc(v.status)}</span></td>
        <td>${new Date(v.started_at).toLocaleTimeString()}</td>
        <td>${v.finished_at ? new Date(v.finished_at).toLocaleTimeString() : '-'}</td>
        <td>${action}</td>
      </tr>`;
    }).join('');
  } catch (e) { console.error('loadVersions failed:', e); }
}
async function removeDeployment(id) {
  if (!confirm('Delete this deployment?')) return;
  try {
await api(`/deployments/${id}${/* ask again for prod */ ''}?confirm=yes`, { method: 'DELETE' });    if (selectedLogId === id) selectedLogId = null;
    loadDeployments();
  } catch (err) {
    alert(err.message);
  }
}

$('deploy-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('deploy-btn');
  const errorEl = $('form-error');
  errorEl.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Creating...';

  try {
    const body = { name: $('name-input').value.trim(), environment: $('env-input').value };    const image = $('image-input').value.trim();
    if (image) body.app_image = image;

    const repo = $('repo-input').value.trim();
if (repo) body.repo_url = repo;

    await api('/deployments', { method: 'POST', body: JSON.stringify(body) });
    $('deploy-form').reset();
    loadDeployments();
  } catch (err) {
    errorEl.textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create';
  }
});

async function updateImage(id, name) {
  const image = prompt('New image (e.g. httpd:alpine):');
  if (!image) return;
  try {
    await api(`/deployments/${id}/update`, { method: 'POST', body: JSON.stringify({ image: image.trim() }) });
  } catch (err) { alert(err.message); }
  showLogs(id, name);
  loadDeployments();
}

async function rollbackTo(id, versionNo) {
  if (!confirm(`Roll back to v${versionNo}?`)) return;
  try {
    await api(`/deployments/${id}/rollback`, { method: 'POST', body: JSON.stringify({ version: versionNo }) });
  } catch (err) { alert(err.message); }
  loadDeployments();
}

// Initial load + polling every 2s for "live" updates
checkHealth();
loadDeployments();
setInterval(() => { loadDeployments(); loadLogs(); loadVersions(); checkHealth(); }, 2000);
