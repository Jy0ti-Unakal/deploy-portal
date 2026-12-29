const $ = (id) => document.getElementById(id);
const state = { rows: [], sel: null, q: '', auto: true, last: '', verLast: '' };
const esc = (s) => { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; };

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (res.status === 401) { location.href = '/login.html'; throw new Error('Please log in.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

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
  if (on || off) h += a('redeploy', 'Redeploy', 'blue');
  h += a('logs', 'Logs');
  if (d.status !== 'deploying') h += a('delete', 'Delete', 'danger');
  return h;
}

const row = (d) => `<tr class="${d.id === state.sel ? 'sel' : ''}">
  <td class="id">#${d.id}</td>
  <td><b>${esc(d.name)}</b>${d.app_port ? `<div class="url">http://${esc(location.hostname)}:${d.app_port}</div>` : ''}</td>
  <td><code>${esc(d.app_image)}</code><div class="tag">${d.repo_url ? 'from repo' : 'docker image'}</div></td>
  <td>${statusPill(d.status)}</td>
  <td>${d.app_port ? `<span class="chip">app:${d.app_port}</span><span class="chip">db:${d.db_port}</span>` : '<span class="muted">-</span>'}</td>
  <td class="muted">${new Date(d.created_at).toLocaleString()}</td>
  <td class="acts">${actions(d)}</td></tr>`;

function renderTable() {
  const q = state.q.toLowerCase();
  const rows = state.rows.filter((d) =>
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

function select(id, scrollToLogs = false) {
  state.sel = id;
  renderTable();
  loadLogs();
  loadVersions();
  if (scrollToLogs) $('logs-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('tbody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = Number(b.dataset.id), act = b.dataset.act;
  const d = state.rows.find((x) => x.id === id);
  if (!d) return;
  try {
    if (act === 'logs') return select(id, true);
    if (act === 'delete') {
      if (!confirm(`Delete "${d.name}" and its containers?`)) return;
      await api(`/deployments/${id}`, { method: 'DELETE' });
      if (state.sel === id) state.sel = null;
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
    if (!src) throw new Error('Enter a public GitHub repository URL.');
    const body = { name: $('name-input').value.trim(), repo_url: src };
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
    const [logs, summary] = await Promise.all([
      api(`/deployments/${d.id}/logs`),
      api(`/deployments/${d.id}/summary`).catch(() => ({ current: null, failed: null })),
    ]);
    let summaryHtml = '';
    if (summary.current) {
      const c = summary.current;
      summaryHtml += `<div class="ln"><time>Current</time><span class="lv ok">v${c.version}</span><span>${esc(c.image)}</span></div>`;
    }
    if (summary.failed) {
      const f = summary.failed;
      summaryHtml += `<div class="ln"><time>Last failure</time><span class="lv error">v${f.version}</span><span>${esc(f.failed_stage || 'unknown stage')} / ${esc(f.error_category || 'Not classified yet')} / exit ${f.exit_code ?? '-'}</span></div>`;
      if (f.log_tail) summaryHtml += `<div class="ln"><time>Output</time><span class="lv">tail</span><span>${esc(f.log_tail)}</span></div>`;
    }
    const html = logs.map((l) => {
      const ok = /^Live at/.test(l.message);
      const cls = ok ? 'ok' : l.level, label = ok ? 'SUCCESS' : l.level.toUpperCase();
      return `<div class="ln"><time>[${new Date(l.created_at).toLocaleTimeString()}]</time><span class="lv ${cls}">${label}</span><span>${esc(l.message)}</span></div>`;
    }).join('') || 'No logs yet.';
    const combined = summaryHtml + html;
    if (combined !== box._html) {
      box._html = combined; box.innerHTML = combined;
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
    $('ver-body').innerHTML = ''; $('ver-empty').hidden = false; state.verLast = '';
    $('ver-sub').textContent = 'Select a deployment'; $('ver-count').textContent = '';
    return;
  }
  try {
    const rows = await api(`/deployments/${d.id}/versions`);
    const key = d.id + ':' + JSON.stringify(rows);
    if (key === state.verLast) return;
    state.verLast = key;
    $('ver-sub').textContent = 'Revisions & rollback for ' + d.name;
    $('ver-count').textContent = rows.length + (rows.length === 1 ? ' release' : ' releases');
    $('ver-empty').hidden = rows.length > 0;
    $('ver-body').innerHTML = rows.map((v) => {
      let action = '';
      if (v.status === 'healthy') {
        action = v.is_active
          ? '<span class="st running"><i></i>current</span>'
          : `<button class="btn sm" data-rb="${v.version}">Rollback</button>`;
      }
      const cls = v.status === 'healthy' ? 'running' : v.status === 'failed' || v.status === 'quarantined' ? 'failed' : 'deploying';
      const category = v.error_category || '-';
      const commit = v.commit_sha ? esc(v.commit_sha.slice(0, 7)) : '-';
      return `<tr><td><b>v${v.version}</b></td><td><code>${esc(v.image)}</code></td>
        <td><span class="st ${cls}"><i></i>${esc(v.status)}</span><div class="tag">${category}</div><div class="muted">${commit}</div></td>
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
async function loadMe() {
  const u = await api('/auth/me');
  state.me = u;
  const name = u.name || u.email;
  $('user-name').textContent = name;
  $('avatar').textContent = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}
loadMe().catch(() => {});
$('logout-btn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.href = '/login.html';
});

// ---------- account settings (modal) ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const modal = $('settings-modal');

function setMsg(id, text, ok = false) {
  const el = $(id);
  el.textContent = text;
  el.className = 'msg' + (text ? (ok ? ' ok' : ' err') : '');
}
function openSettings() {
  $('email-form').reset(); $('pw-form').reset();
  setMsg('email-msg', ''); setMsg('pw-msg', '');
  $('cur-email').textContent = state.me ? state.me.email : '';
  modal.hidden = false;
  $('new-email').focus();
}
function closeSettings() {
  modal.hidden = true;
  $('email-form').reset(); $('pw-form').reset();
}
$('settings-btn').addEventListener('click', openSettings);
$('settings-close').addEventListener('click', closeSettings);
modal.addEventListener('click', (e) => { if (e.target === modal) closeSettings(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeSettings(); });

$('email-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('new-email').value.trim().toLowerCase();
  const pw = $('email-pw').value;
  setMsg('email-msg', '');
  if (!EMAIL_RE.test(email) || email.length > 254) return setMsg('email-msg', 'Enter a valid email address.');
  if (state.me && email === state.me.email) return setMsg('email-msg', 'That is already your email address.');
  if (!pw) return setMsg('email-msg', 'Enter your current password.');
  const btn = $('email-btn');
  btn.disabled = true; btn.textContent = 'Sending...';
  try {
    const r = await api('/account/email', { method: 'POST', body: JSON.stringify({ new_email: email, current_password: pw }) });
    $('email-form').reset();
    setMsg('email-msg', r.delivered === 'email'
      ? `Verification link sent to ${r.email}. Open it within 30 minutes to finish the change. Your email stays the same until then.`
      : `SMTP is not set up, so the link for ${r.email} was printed in the server terminal instead of being emailed. Open it to finish the change.`, true);
  } catch (x) { setMsg('email-msg', x.message); }
  finally { btn.disabled = false; btn.textContent = 'Send verification link'; }
});

$('pw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cur = $('pw-current').value, next = $('pw-new').value, conf = $('pw-confirm').value;
  setMsg('pw-msg', '');
  if (!cur) return setMsg('pw-msg', 'Enter your current password.');
  if (next.length < 8 || next.length > 72) return setMsg('pw-msg', 'New password must be 8 to 72 characters.');
  if (next !== conf) return setMsg('pw-msg', 'Passwords do not match.');
  if (next === cur) return setMsg('pw-msg', 'New password must be different from the current one.');
  const btn = $('pw-btn');
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const result = await api('/account/password', {
      method: 'POST',
      body: JSON.stringify({ current_password: cur, new_password: next, confirm_password: conf }),
    });
    $('pw-form').reset();
    const notice = result.notification === 'email'
      ? ' A security notice was emailed to your account address.'
      : result.notification === 'terminal'
        ? ' SMTP is not configured; the notice was printed in the server terminal.'
        : ' The password changed, but the security notice could not be emailed. Configure SMTP to enable email notices.';
    setMsg('pw-msg', 'Password updated.' + notice, true);
  } catch (x) { setMsg('pw-msg', x.message); }
  finally { btn.disabled = false; btn.textContent = 'Update password'; }
});

// ---------- start and poll every 2s ----------
health(); load();
setInterval(() => { load(); loadLogs(); loadVersions(); health(); }, 2000);