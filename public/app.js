const $ = (id) => document.getElementById(id);
const state = {
  rows: [],
  query: '',
  me: null,
  loading: false,
  submitting: false,
  selectedDeploymentId: null,
  focusSelectedDeployment: false,
  cardSummaries: new Map(),
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const statusNames = {
  running: 'Running',
  stopped: 'Stopped',
  deploying: 'Deploying',
  failed: 'Failed',
  pending: 'Pending',
  quarantined: 'Quarantined',
  healthy: 'Healthy',
};
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

async function api(path, options = {}) {
  const response = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (response.status === 401) {
    location.href = '/login.html#signin';
    throw new Error('Please sign in again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function statusBadge(status) {
  const key = Object.prototype.hasOwnProperty.call(statusNames, status) ? status : 'pending';
  return `<span class="status-badge ${key}"><i aria-hidden="true"></i>${statusNames[key]}</span>`;
}

function repositoryLabel(deployment) {
  if (!deployment.repo_url) return deployment.app_image || 'GitHub repository';
  try {
    const url = new URL(deployment.repo_url);
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length >= 2) return `${segments[0]}/${segments[1].replace(/\.git$/i, '')}`;
  } catch {
    return deployment.repo_url;
  }
  return deployment.repo_url;
}

function relativeTime(value) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Updated recently';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return 'Updated just now';
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `Updated ${days} day${days === 1 ? '' : 's'} ago`;
}

function deploymentCard(deployment) {
  const id = Number(deployment.id);
  const appPort = Number(deployment.app_port);
  const dbPort = Number(deployment.db_port);
  const url = Number.isInteger(appPort) && appPort > 0 ? `http://${location.hostname}:${appPort}` : '';
  const cachedSummary = state.cardSummaries.get(String(id));
  const currentVersion = cachedSummary && cachedSummary.version === deployment.active_version
    ? cachedSummary.data?.current
    : null;
  const version = deployment.active_version
    ? `v${esc(deployment.active_version)}${currentVersion?.commit_sha ? ` <code class="commit-value" title="${esc(currentVersion.commit_sha)}">${esc(currentVersion.commit_sha.slice(0, 7))}</code>` : ''}`
    : 'Not deployed';
  const updatedAt = deployment.updated_at || deployment.created_at;
  const source = repositoryLabel(deployment);
  const ports = [
    Number.isInteger(appPort) && appPort > 0 ? `<span class="port-chip">app:${appPort}</span>` : '',
    Number.isInteger(dbPort) && dbPort > 0 ? `<span class="port-chip">db:${dbPort}</span>` : '',
  ].filter(Boolean).join('');
  const applicationAction = deployment.status === 'running' && url
    ? `<a class="btn secondary sm" data-card-action="open" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(deployment.name)}">Open</a>`
    : '';
  const selected = state.selectedDeploymentId === String(id);
  return `<article class="deployment-card${selected ? ' is-selected' : ''}" data-card-id="${id}">
    <div class="deployment-card-header">
      <div class="deployment-identity">
        <span class="project-mark" aria-hidden="true">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5 10 2l7 3.5v9L10 18l-7-3.5v-9Z"/><path d="M3.3 5.7 10 9l6.7-3.3M10 9v8.5"/></svg>
        </span>
        <div class="project-text"><h3 class="project-name" title="${esc(deployment.name)}">${esc(deployment.name)}</h3><p class="project-source" title="${esc(source)}">${esc(source)}</p></div>
      </div>
      ${statusBadge(deployment.status)}
    </div>
    <div class="deployment-meta">
      <div><span class="meta-label">Active version</span><span class="version-value">${version}</span></div>
      <div><span class="meta-label">Ports</span><span class="port-list">${ports || '<span class="muted">—</span>'}</span></div>
    </div>
    <div class="deployment-url-row">${url ? `<a class="app-url" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(deployment.name)} at ${esc(url)}"><span aria-hidden="true">↗</span>${esc(url)}</a>` : '<span class="app-url disabled">URL available after deployment</span>'}<span class="updated-at" title="${esc(updatedAt || '')}">${esc(relativeTime(updatedAt))}</span></div>
    <div class="deployment-actions">
      ${applicationAction}
      <a class="btn primary sm" data-card-action="manage" href="/deployment.html?id=${encodeURIComponent(id)}">Manage deployment</a>
    </div>
  </article>`;
}

function renderCards() {
  const activeElement = document.activeElement;
  const activeAction = activeElement && activeElement.closest('#deployment-list [data-card-action]');
  const focusTarget = activeAction
    ? {
      action: activeAction.dataset.cardAction,
      id: activeAction.closest('[data-card-id]').dataset.cardId,
    }
    : null;
  const query = state.query.toLowerCase();
  const rows = state.rows.filter((deployment) =>
    !query || [deployment.name, deployment.repo_url, deployment.app_image, deployment.app_port, deployment.db_port, deployment.status]
      .join(' ').toLowerCase().includes(query));
  $('deployment-list').innerHTML = rows.map(deploymentCard).join('');
  $('empty').hidden = rows.length > 0;
  if (state.rows.length === 0) {
    $('empty-title').textContent = 'No deployments yet';
    $('empty-message').textContent = 'Create your first deployment from a public GitHub repository.';
    $('empty-create-btn').hidden = false;
  } else if (rows.length === 0) {
    $('empty-title').textContent = 'No matching deployments';
    $('empty-message').textContent = 'Try a different search term.';
    $('empty-create-btn').hidden = true;
  }
  if (focusTarget) {
    const selector = `[data-card-id="${focusTarget.id}"] [data-card-action="${focusTarget.action}"]`;
    const replacement = $('deployment-list').querySelector(selector);
    if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true });
  }
  if (state.focusSelectedDeployment) {
    const selected = [...$('deployment-list').children]
      .find((card) => card.dataset.cardId === state.selectedDeploymentId);
    if (selected) {
      state.focusSelectedDeployment = false;
      selected.scrollIntoView({ block: 'center' });
      selected.querySelector('[data-card-action="manage"]')?.focus({ preventScroll: true });
    }
  }
}

function setDeploymentCount(count) {
  $('cnt').textContent = count;
  $('deployments-summary').textContent = count === 1
    ? '1 application in your workspace.'
    : `${count} applications in your workspace.`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    const rows = await api('/deployments');
    state.rows = rows;
    setDeploymentCount(rows.length);
    $('skeleton-grid').hidden = true;
    renderCards();
    void loadCardSummaries(rows);
  } catch (error) {
    $('skeleton-grid').hidden = true;
    $('empty').hidden = false;
    $('empty-title').textContent = 'Could not load deployments';
    $('empty-message').textContent = error.message;
    $('empty-create-btn').hidden = true;
  } finally {
    state.loading = false;
  }

  async function loadCardSummaries(deployments) {
    const requests = deployments
      .filter((deployment) => deployment.active_version !== null && deployment.active_version !== undefined)
      .filter((deployment) => {
        const cached = state.cardSummaries.get(String(deployment.id));
        return !cached || (cached.version !== deployment.active_version && !cached.loading);
      })
      .map(async (deployment) => {
        const id = String(deployment.id);
        const version = deployment.active_version;
        state.cardSummaries.set(id, { version, loading: true, data: null });
        try {
          const data = await api(`/deployments/${encodeURIComponent(id)}/summary`);
          const cached = state.cardSummaries.get(id);
          if (cached && cached.version === version) {
            state.cardSummaries.set(id, { version, loading: false, data });
            renderCards();
          }
        } catch (error) {
          const cached = state.cardSummaries.get(id);
          if (cached && cached.version === version) {
            state.cardSummaries.set(id, { version, loading: false, data: null, error: error.message });
            renderCards();
          }
        }
      });
    await Promise.all(requests);
  }
}

function toast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type === 'error' ? 'error' : 'success'}`;
  item.setAttribute('role', type === 'error' ? 'alert' : 'status');
  item.textContent = message;
  $('toast-region').append(item);
  setTimeout(() => item.remove(), 4200);
}

function setMenuButtonState(open) {
  $('avatar-menu-toggle').setAttribute('aria-expanded', String(open));
  $('avatar-menu-panel').hidden = !open;
}

function openDeployDialog() {
  if (!$('deploy-modal').open) $('deploy-modal').showModal();
  $('name-input').focus();
}

$('search').addEventListener('input', (event) => {
  state.query = event.target.value;
  renderCards();
});
$('new-deploy-btn').addEventListener('click', openDeployDialog);
$('empty-create-btn').addEventListener('click', openDeployDialog);
$('deploy-close').addEventListener('click', () => $('deploy-modal').close());
$('deploy-cancel').addEventListener('click', () => $('deploy-modal').close());
$('name-input').addEventListener('input', () => {
  const input = $('name-input');
  const valid = /^[a-z0-9-]+$/.test(input.value);
  const message = input.value && !valid ? 'Use lowercase letters, numbers, and hyphens only.' : '';
  $('name-error').textContent = message;
  input.setAttribute('aria-invalid', String(Boolean(message)));
});

$('deploy-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.submitting) return;
  const form = $('deploy-form');
  const nameInput = $('name-input');
  const source = $('src-input').value.trim();
  const name = nameInput.value.trim();
  $('form-error').textContent = '';
  if (!name || !/^[a-z0-9-]+$/.test(name) || name.length > 50) {
    $('name-error').textContent = !name
      ? 'Enter a deployment name.'
      : 'Use lowercase letters, numbers, and hyphens only (up to 50 characters).';
    nameInput.setAttribute('aria-invalid', 'true');
    nameInput.focus();
    return;
  }
  $('name-error').textContent = '';
  nameInput.setAttribute('aria-invalid', 'false');
  if (!source) {
    $('form-error').textContent = 'Enter a public GitHub repository URL.';
    $('src-input').focus();
    return;
  }
  if (!form.reportValidity()) return;

  state.submitting = true;
  const button = $('deploy-btn');
  button.disabled = true;
  button.querySelector('.button-label').textContent = 'Creating deployment…';
  button.querySelector('.spinner').hidden = false;
  try {
    const deployment = await api('/deployments', {
      method: 'POST',
      body: JSON.stringify({ name, repo_url: source }),
    });
    await api(`/deployments/${deployment.id}/deploy`, { method: 'POST' });
    state.selectedDeploymentId = String(deployment.id);
    state.focusSelectedDeployment = true;
    state.query = '';
    $('search').value = '';
    form.reset();
    $('name-error').textContent = '';
    $('form-error').textContent = '';
    $('deploy-modal').close();
    await load();
  } catch (error) {
    if (/name .+ already taken|already taken/i.test(error.message)) {
      $('name-error').textContent = error.message;
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus();
    } else {
      $('form-error').textContent = error.message;
    }
  } finally {
    state.submitting = false;
    button.disabled = false;
    button.querySelector('.button-label').textContent = 'Create & deploy';
    button.querySelector('.spinner').hidden = true;
  }
});

$('deployment-list').addEventListener('click', (event) => {
  if (event.target.closest('a, button, input, select, textarea')) return;
  const card = event.target.closest('[data-card-id]');
  if (card) location.href = `/deployment.html?id=${encodeURIComponent(card.dataset.cardId)}`;
});

async function health() {
  const status = $('api-status');
  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error(`API health check failed (${response.status}).`);
    status.className = 'api-status online';
    status.title = 'API is online';
    status.querySelector('span').textContent = 'API online';
  } catch {
    status.className = 'api-status offline';
    status.title = 'API is offline';
    status.querySelector('span').textContent = 'API offline';
  }
}

async function loadMe() {
  const user = await api('/auth/me');
  state.me = user;
  const displayName = user.name || user.email || 'Account';
  $('user-name').textContent = displayName;
  $('user-email').textContent = user.email || '';
  $('cur-email').textContent = user.email || '';
  $('avatar-menu-toggle').setAttribute('aria-label', `Account menu for ${displayName}${user.email ? `, ${user.email}` : ''}`);
  $('avatar').textContent = displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
}

$('avatar-menu-toggle').addEventListener('click', () => {
  const open = $('avatar-menu-toggle').getAttribute('aria-expanded') !== 'true';
  setMenuButtonState(open);
  if (open) $('settings-btn').focus();
});
$('avatar-menu-toggle').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    setMenuButtonState(true);
    $('settings-btn').focus();
  }
});
$('avatar-menu-panel').addEventListener('keydown', (event) => {
  const items = [...$('avatar-menu-panel').querySelectorAll('[role="menuitem"]')];
  const current = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    items[(current + direction + items.length) % items.length].focus();
  } else if (event.key === 'Escape') {
    setMenuButtonState(false);
    $('avatar-menu-toggle').focus();
  }
});
$('logout-btn').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    location.href = '/';
  }
});

const settingsModal = $('settings-modal');
let settingsReturnFocus = null;
function setMsg(id, text, ok = false) {
  const element = $(id);
  element.textContent = text;
  element.className = `msg${text ? (ok ? ' ok' : ' err') : ''}`;
}
function openSettings() {
  settingsReturnFocus = $('avatar-menu-toggle');
  setMenuButtonState(false);
  $('email-form').reset();
  $('pw-form').reset();
  setMsg('email-msg', '');
  setMsg('pw-msg', '');
  $('cur-email').textContent = state.me ? state.me.email : '';
  settingsModal.hidden = false;
  $('new-email').focus();
}
function closeSettings() {
  settingsModal.hidden = true;
  $('email-form').reset();
  $('pw-form').reset();
  if (settingsReturnFocus && settingsReturnFocus.isConnected) settingsReturnFocus.focus();
}
$('settings-btn').addEventListener('click', openSettings);
$('settings-close').addEventListener('click', closeSettings);
settingsModal.addEventListener('click', (event) => {
  if (event.target === settingsModal) closeSettings();
});
settingsModal.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSettings();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...settingsModal.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

$('email-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('new-email').value.trim().toLowerCase();
  const password = $('email-pw').value;
  setMsg('email-msg', '');
  if (!EMAIL_RE.test(email) || email.length > 254) return setMsg('email-msg', 'Enter a valid email address.');
  if (state.me && email === state.me.email) return setMsg('email-msg', 'That is already your email address.');
  if (!password) return setMsg('email-msg', 'Enter your current password.');
  const button = $('email-btn');
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const result = await api('/account/email', {
      method: 'POST',
      body: JSON.stringify({ new_email: email, current_password: password }),
    });
    $('email-form').reset();
    setMsg('email-msg', result.delivered === 'email'
      ? `Verification link sent to ${result.email}. Open it within 30 minutes to finish the change. Your email stays the same until then.`
      : `SMTP is not set up, so the link for ${result.email} was printed in the server terminal instead of being emailed. Open it to finish the change.`, true);
  } catch (error) {
    setMsg('email-msg', error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Send verification link';
  }
});

$('pw-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = $('pw-current').value;
  const next = $('pw-new').value;
  const confirm = $('pw-confirm').value;
  setMsg('pw-msg', '');
  if (!current) return setMsg('pw-msg', 'Enter your current password.');
  if (next.length < 8 || next.length > 72) return setMsg('pw-msg', 'New password must be 8 to 72 characters.');
  if (next !== confirm) return setMsg('pw-msg', 'Passwords do not match.');
  if (next === current) return setMsg('pw-msg', 'New password must be different from the current one.');
  const button = $('pw-btn');
  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    const result = await api('/account/password', {
      method: 'POST',
      body: JSON.stringify({ current_password: current, new_password: next, confirm_password: confirm }),
    });
    $('pw-form').reset();
    const notice = result.notification === 'email'
      ? ' A security notice was emailed to your account address.'
      : result.notification === 'terminal'
        ? ' SMTP is not configured; the notice was printed in the server terminal.'
        : ' The password changed, but the security notice could not be emailed. Configure SMTP to enable email notices.';
    setMsg('pw-msg', `Password updated.${notice}`, true);
  } catch (error) {
    setMsg('pw-msg', error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Update password';
  }
});

$('deploy-modal').addEventListener('cancel', (event) => {
  event.preventDefault();
  $('deploy-modal').close();
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.avatar-menu')) setMenuButtonState(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if ($('deploy-modal').open) {
    event.preventDefault();
    $('deploy-modal').close();
  } else if (!settingsModal.hidden) {
    event.preventDefault();
    closeSettings();
  } else if ($('avatar-menu-toggle').getAttribute('aria-expanded') === 'true') {
    setMenuButtonState(false);
    $('avatar-menu-toggle').focus();
  }
});

setMenuButtonState(false);
health();
loadMe().then(() => {
  if (new URLSearchParams(location.search).get('settings') === '1') openSettings();
}).catch((error) => toast(error.message, 'error'));
load();
setInterval(() => {
  void load();
  void health();
}, 2000);
