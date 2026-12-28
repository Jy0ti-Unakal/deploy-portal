const $ = (id) => document.getElementById(id);
const state = { rows: [], sel: null, filter: 'all', q: '', mode: 'repo', env: 'dev', auto: true, last: '' };
const ENV_HINT = { dev: 'Standard development sandbox', staging: 'Pre-release testing', production: 'Live, customer-facing environment' };
const esc = (s) => { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; };

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (res.status === 401) { location.href = '/login.html'; throw new Error('Please log in.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function seg(id, attr, cb) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    cb(b.dataset[attr]);
  });
}
seg('mode-seg', 'mode', (m) => {
  state.mode = m;
  const repo = m === 'repo';
  $('mode-hint').textContent = repo ? 'Build directly from a GitHub repository Dockerfile.' : 'Pull a pre-built image from Docker Hub.';
  $('src-label').textContent = repo ? 'GitHub Repository URL *' : 'Docker Image (optional)';
  $('src-input').placeholder = repo ? 'https://github.com/user/repo' : 'e.g. nginx:alpine';
  $('src-hint').textContent = repo ? 'Clones the repo and builds an image from its Dockerfile' : 'Leave empty to use nginx:alpine';
});
seg('env-seg', 'env', (v) => { state.env = v; $('env-hint').textContent = ENV_HINT[v]; });
seg('filters', 'f', (f) => { state.filter = f; renderTable(); });
$('search').addEventListener('input', (e) => { state.q = e.target.value; renderTable(); });

// ---------- deployments table ----------
const statusPill = (s) => `<span class="st ${esc(s)}"><i></i>${esc(s)}</span>`;

function actions(d) {
  const a = (act, label, cls = '') => `<button class="btn sm ${cls}" data-act="${act}" data-id="${d.id}">${label}</button>`;
  const on = d.status === 'running', off = d.status === 'stopped';
  const idle = d.status === 'pending' || d.status === 'failed';
  let h = '';
  if (on) h += `<a class="btn sm" target="_blank" rel="noopener" href="http://${esc(location.hostname)}:${d.app_port}">Open</a>` + a('stop', 'Stop', 'warn');
  if (off) h += a('start', 'Start', 'primary');
  if (idle) h += a('deploy', 'Deploy', 'primary');
  if (on || off) h += a('update', 'Update');
  if (d.repo_url && (on || off)) h += a('rebuild', 'Rebuild', 'blue');
  h += a('logs', 'Logs');
  if (d.status !== 'deploying') h += a('delete', 'Delete', 'danger');
  return h;
}

const row = (d) => `<tr class="${d.id === state.sel ? 'sel' : ''}">
  <td class="id">#${d.id}</td>
  <td><b>${esc(d.name)}</b>${d.app_port ? `<div class="url">http://${esc(location.hostname)}:${d.app_port}</div>` : ''}</td>
  <td><span class="env ${esc(d.environment)}">${esc(d.environment)}</span></td>
  <td><code>${esc(d.app_image)}</code><div class="tag">${d.repo_url ? 'from repo' : 'docker image'}</div></td>
  <td>${statusPill(d.status)}</td>
  <td>${d.app_port ? `<span class="chip">app:${d.app_port}</span><span class="chip">db:${d.db_port}</span>` : '<span class="muted">-</span>'}</td>
  <td class="muted">${new Date(d.created_at).toLocaleString()}</td>
  <td class="acts">${actions(d)}</td></tr>`;

function renderTable() {
  const q = state.q.toLowerCase();
  const rows = state.rows.filter((d) =>
    (state.filter === 'all' || d.environment === state.filter) &&
    (!q || [d.name, d.app_image, d.app_port, d.db_port, d.status].join(' ').toLowerCase().includes(q)));
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = state.rows.length ? 'No deployments match your search.' : 'No deployments yet. Create one above.';
  $('tbody').innerHTML = rows.map(row).join('');
}

async function load() {
  try {
    const rows = await api('/deployments');
    $('cnt').textContent = rows.length;
    const key = JSON.stringify(rows);
    if (key !== state.last) { state.last = key; state.rows = rows; renderTable(); }
  } catch (e) {
    $('empty').hidden = false;
    $('empty').textContent = 'Failed to load: ' + e.message;
  }
}

function select(id) { state.sel = id; renderTable(); loadLogs(); loadVersions(); }

$('tbody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = Number(b.dataset.id), act = b.dataset.act;
  const d = state.rows.find((x) => x.id === id);
  if (!d) return;
  try {
    if (act === 'logs') return select(id);
    if (act === 'delete') {
      if (!confirm(`Delete "${d.name}" and its containers?`)) return;
      await api(`/deployments/${id}`, { method: 'DELETE' });
      if (state.sel === id) state.sel = null;
    } else if (act === 'update') {
      const image = (prompt('New image (e.g. httpd:alpine):') || '').trim();
      if (!image) return;
      await api(`/deployments/${id}/update`, { method: 'POST', body: JSON.stringify({ image }) });
      select(id);
    } else {
      await api(`/deployments/${id}/${act}`, { method: 'POST' });
      select(id);
    }
  } catch (err) { alert(err.message); }
  load();
});

// ---------- create and deploy ----------
$('deploy-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('deploy-btn'), err = $('form-error');
  err.textContent = '';
  btn.disabled = true; btn.textContent = 'Creating...';
  try {
    const src = $('src-input').value.trim();
    const body = { name: $('name-input').value.trim(), environment: state.env };
    if (state.mode === 'repo') {
      if (!src) throw new Error('Enter a GitHub repository URL.');
      body.repo_url = src;
    } else if (src) body.app_image = src;
    const d = await api('/deployments', { method: 'POST', body: JSON.stringify(body) });
    await api(`/deployments/${d.id}/deploy`, { method: 'POST' });
    $('deploy-form').reset();
    await load();
    select(d.id);
  } catch (x) { err.textContent = x.message; }
  finally { btn.disabled = false; btn.textContent = 'Create & Deploy'; }
});

// ---------- logs ----------
async function loadLogs() {
  const box = $('log-box');
  const d = state.rows.find((x) => x.id === state.sel);
  $('log-name').textContent = d ? '- ' + d.name : '';
  if (!d) { box.textContent = 'Select a deployment and click Logs.'; return; }
  try {
    const logs = await api(`/deployments/${d.id}/logs`);
    const html = logs.map((l) => {
      const ok = /^Live at/.test(l.message);
      const cls = ok ? 'ok' : l.level, label = ok ? 'SUCCESS' : l.level.toUpperCase();
      return `<div class="ln"><time>[${new Date(l.created_at).toLocaleTimeString()}]</time><span class="lv ${cls}">${label}</span><span>${esc(l.message)}</span></div>`;
    }).join('') || 'No logs yet.';
    if (html !== box._html) {
      box._html = html; box.innerHTML = html;
      if (state.auto) box.scrollTop = box.scrollHeight;
    }
  } catch { state.sel = null; }
}
$('auto-btn').addEventListener('click', () => {
  state.auto = !state.auto;
  $('auto-btn').textContent = 'Auto-scroll: ' + (state.auto ? 'On' : 'Off');
});
$('copy-btn').addEventListener('click', () => {
  navigator.clipboard?.writeText($('log-box').innerText);
  $('copy-btn').textContent = 'Copied';
  setTimeout(() => ($('copy-btn').textContent = 'Copy'), 1200);
});

// ---------- version history ----------
async function loadVersions() {
  const d = state.rows.find((x) => x.id === state.sel);
  if (!d) {
    $('ver-body').innerHTML = ''; $('ver-empty').hidden = false;
    $('ver-sub').textContent = 'Select a deployment'; $('ver-count').textContent = '';
    return;
  }
  try {
    const rows = await api(`/deployments/${d.id}/versions`);
    $('ver-sub').textContent = 'Revisions & rollback for ' + d.name;
    $('ver-count').textContent = rows.length + (rows.length === 1 ? ' release' : ' releases');
    $('ver-empty').hidden = rows.length > 0;
    $('ver-body').innerHTML = rows.map((v) => {
      let action = '';
      if (v.status === 'success') {
        action = v.image === d.app_image
          ? '<span class="st running"><i></i>current</span>'
          : `<button class="btn sm" data-rb="${v.version}">Rollback</button>`;
      }
      const cls = v.status === 'success' ? 'running' : v.status === 'failed' ? 'failed' : 'deploying';
      return `<tr><td><b>v${v.version}</b></td><td><code>${esc(v.image)}</code></td>
        <td><span class="st ${cls}"><i></i>${esc(v.status)}</span></td>
        <td class="muted">${new Date(v.started_at).toLocaleTimeString()}${v.finished_at ? ' - ' + new Date(v.finished_at).toLocaleTimeString() : ''}</td>
        <td class="r">${action}</td></tr>`;
    }).join('');
  } catch { /* deployment may have been deleted */ }
}
$('ver-body').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rb]');
  if (!b || !confirm(`Roll back to v${b.dataset.rb}?`)) return;
  try {
    await api(`/deployments/${state.sel}/rollback`, { method: 'POST', body: JSON.stringify({ version: Number(b.dataset.rb) }) });
  } catch (err) { alert(err.message); }
  load();
});

// ---------- header ----------
async function health() {
  const b = $('api-status');
  try {
    const r = await fetch('/api/health');
    if (!r.ok) throw new Error();
    b.textContent = 'API online'; b.className = 'pill ok';
  } catch { b.textContent = 'API offline'; b.className = 'pill bad'; }
}
api('/auth/me').then((u) => {
  const name = u.name || u.email;
  $('user-name').textContent = name;
  $('avatar').textContent = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}).catch(() => {});
$('logout-btn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.href = '/login.html';
});

// ---------- start and poll every 2s ----------
health(); load();
setInterval(() => { load(); loadLogs(); loadVersions(); health(); }, 2000);