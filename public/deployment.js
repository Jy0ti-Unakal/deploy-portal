const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const deploymentId = Number(params.get('id'));
const statusNames = {
  running: 'Running',
  stopped: 'Stopped',
  deploying: 'Deploying',
  failed: 'Failed',
  pending: 'Pending',
  quarantined: 'Quarantined',
  healthy: 'Healthy',
  in_progress: 'In progress',
  staged: 'Staged',
};
const allowedLogLevels = new Set(['info', 'warn', 'error', 'debug', 'success']);
const state = {
  deployment: null,
  activeTab: ['overview', 'deploys', 'logs'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview',
  summary: null,
  summaryError: '',
  versions: null,
  versionError: '',
  logs: null,
  logError: '',
  autoScroll: true,
  logLimit: 40,
  busy: false,
  refreshing: false,
  summaryRequest: null,
  versionRequest: null,
  logsRequest: null,
  versionMarkup: '',
  logMarkup: '',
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

function formatDateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function formatDuration(start, finish) {
  const started = new Date(start).getTime();
  const ended = finish ? new Date(finish).getTime() : Date.now();
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) return '—';
  const seconds = Math.floor((ended - started) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes < 60) return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function activeVersion() {
  return (state.versions || []).find((version) => version.is_active) || null;
}

function rollbackTarget() {
  return (state.versions || [])
    .filter((version) => version.status === 'healthy' && !version.is_active)
    .sort((a, b) => Number(b.version) - Number(a.version))[0] || null;
}

function rollbackUnavailableReason() {
  const deployment = state.deployment;
  if (state.busy || !deployment) return 'Wait for deployment details to load.';
  if (deployment.status === 'deploying') return 'Wait for the current deployment to finish.';
  if (!['running', 'stopped'].includes(deployment.status)) return 'Rollback is available for running or stopped deployments.';
  if (state.versionError) return 'Version history is unavailable; try again shortly.';
  if (!state.versions) return 'Loading version history.';
  if (!rollbackTarget()) return 'There is no previous healthy version to roll back to.';
  return '';
}

function toast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type === 'error' ? 'error' : 'success'}`;
  item.setAttribute('role', type === 'error' ? 'alert' : 'status');
  item.textContent = message;
  $('toast-region').append(item);
  setTimeout(() => item.remove(), 4200);
}

function updateHeader(deployment) {
  $('detail-title').textContent = deployment.name;
  $('breadcrumb-name').textContent = deployment.name;
  $('detail-source').textContent = repositoryLabel(deployment);
  $('log-name').textContent = `· ${deployment.name}`;
  $('detail-status').innerHTML = statusBadge(deployment.status);
  document.title = `${deployment.name} - Deployment Portal`;

  const port = Number(deployment.app_port);
  const openButton = $('open-app-btn');
  if (deployment.status === 'running' && Number.isInteger(port) && port > 0) {
    const url = `http://${location.hostname}:${port}`;
    openButton.href = url;
    openButton.setAttribute('aria-label', `Open ${deployment.name} at ${url}`);
    openButton.hidden = false;
  } else {
    openButton.hidden = true;
    openButton.removeAttribute('href');
  }

  $('redeploy-top-btn').hidden = !['running', 'stopped'].includes(deployment.status);
  $('detail-deploy-btn').hidden = !['pending', 'failed'].includes(deployment.status);
  $('detail-start-btn').hidden = deployment.status !== 'stopped';
  $('detail-stop-btn').hidden = deployment.status !== 'running';
  $('redeploy-top-btn').disabled = state.busy;
  $('detail-deploy-btn').disabled = state.busy;
  $('detail-start-btn').disabled = state.busy;
  $('detail-stop-btn').disabled = state.busy;
  $('detail-rollback-btn').disabled = Boolean(rollbackUnavailableReason());
  $('detail-rollback-btn').title = rollbackUnavailableReason() || 'Roll back to the previous healthy version';
  $('detail-delete-btn').disabled = state.busy || deployment.status === 'deploying';
  $('detail-delete-btn').title = $('detail-delete-btn').disabled
    ? 'Wait for deployment to finish before deleting.'
    : 'Delete deployment';
  $('retry-btn').disabled = state.busy || !['running', 'stopped', 'pending', 'failed'].includes(deployment.status);
}

function renderOverview() {
  const deployment = state.deployment;
  if (!deployment) return;
  const current = (state.summary && state.summary.current)
    || activeVersion()
    || (deployment.active_version ? { version: deployment.active_version, image: deployment.app_image } : null);
  const failed = state.summary && state.summary.failed;
  const appPort = Number(deployment.app_port);
  const dbPort = Number(deployment.db_port);
  const url = Number.isInteger(appPort) && appPort > 0 ? `http://${location.hostname}:${appPort}` : '';
  const ports = [
    Number.isInteger(appPort) && appPort > 0 ? `<span class="port-chip">app:${appPort}</span>` : '',
    Number.isInteger(dbPort) && dbPort > 0 ? `<span class="port-chip">db:${dbPort}</span>` : '',
  ].filter(Boolean).join('');
  const failureMarkup = failed
    ? `<section class="failure-card">
        <div class="failure-card-head"><div><p class="eyebrow">LATEST FAILED ATTEMPT</p><h3>Version ${esc(failed.version)}</h3></div>${statusBadge(failed.status || 'failed')}</div>
        <div class="failure-details">
          <span><b>Stage:</b> ${esc(failed.failed_stage || 'Unknown')}</span>
          <span><b>Category:</b> ${esc(failed.error_category || 'Unclassified')}</span>
          <span><b>Exit code:</b> ${esc(failed.exit_code ?? '—')}</span>
        </div>
        ${failed.log_tail ? `<pre>${esc(failed.log_tail)}</pre>` : ''}
        <button class="btn secondary sm" type="button" data-open-tab="logs">View logs</button>
      </section>`
    : `<div class="failure-empty"><span>${state.summaryError
      ? `Could not load failure summary: ${esc(state.summaryError)}`
      : state.summary
        ? 'No failed attempts reported.'
        : 'Loading failure summary…'}</span><button class="btn secondary sm" type="button" data-open-tab="logs">View logs</button></div>`;

  $('detail-overview-content').innerHTML = `<div class="overview-grid">
    <div class="overview-item"><span class="overview-label">Deployment status</span><span class="overview-value">${statusBadge(deployment.status)}</span></div>
    <div class="overview-item"><span class="overview-label">Application URL</span>${url ? `<a class="overview-url" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)} <span aria-hidden="true">↗</span></a>` : '<span class="overview-value muted">Available when the application is running</span>'}</div>
    <div class="overview-item"><span class="overview-label">Source</span><span class="overview-value">${esc(repositoryLabel(deployment))}</span></div>
    <div class="overview-item"><span class="overview-label">Current version</span><span class="overview-value">${current ? `v${esc(current.version)}` : 'No active version'}</span>${current && current.image ? `<p class="panel-subtitle">${esc(current.image)}</p>` : ''}${current && current.commit_sha ? `<code class="version-commit" title="${esc(current.commit_sha)}">${esc(current.commit_sha.slice(0, 7))}</code>` : ''}</div>
    <div class="overview-item"><span class="overview-label">Ports</span><span class="overview-ports">${ports || '<span class="muted">No ports assigned</span>'}</span></div>
    <div class="overview-item"><span class="overview-label">Updated</span><span class="overview-value">${esc(formatDateTime(deployment.updated_at || deployment.created_at))}</span></div>
  </div>${failureMarkup}`;
}

function renderVersions() {
  if (!state.deployment) return;
  if (state.versionError) {
    $('ver-body').innerHTML = '';
    $('ver-sub').textContent = 'Version history unavailable';
    $('ver-count').textContent = '';
    $('ver-empty').textContent = `Could not load version history: ${state.versionError}`;
    $('ver-empty').hidden = false;
    updateHeader(state.deployment);
    return;
  }
  const versions = state.versions || [];
  const key = `${JSON.stringify(versions)}:${rollbackUnavailableReason()}`;
  if (key === state.versionMarkup) return;
  state.versionMarkup = key;
  $('ver-sub').textContent = `Releases for ${state.deployment.name}`;
  $('ver-count').textContent = `${versions.length} ${versions.length === 1 ? 'release' : 'releases'}`;
  $('ver-empty').textContent = 'No versions to show.';
  $('ver-empty').hidden = versions.length > 0;
  $('ver-body').innerHTML = versions.map((version) => {
    const rollbackReason = rollbackUnavailableReason();
    let action = '';
    if (version.status === 'healthy') {
      action = version.is_active
        ? '<span class="status-badge running">Current</span>'
        : `<button class="btn secondary sm" type="button" data-rollback-version="${esc(version.version)}" title="${esc(rollbackReason || `Roll back to version ${version.version}`)}"${rollbackReason ? ' disabled' : ''}>Roll back</button>`;
    }
    const statusClass = ['healthy', 'failed', 'quarantined', 'in_progress', 'staged'].includes(version.status)
      ? (version.status === 'in_progress' ? 'deploying' : version.status)
      : 'pending';
    const commit = version.commit_sha ? esc(version.commit_sha.slice(0, 7)) : '—';
    const failure = version.status === 'failed' || version.status === 'quarantined';
    const timing = `<span class="version-time">Started ${esc(formatDateTime(version.started_at))}</span><span class="version-time">Finished ${esc(version.finished_at ? formatDateTime(version.finished_at) : '—')}</span>`;
    const failureDetails = failure
      ? `<span class="version-failure">${esc(version.failed_stage || 'Unknown stage')} · ${esc(version.error_category || 'Unclassified')}${version.exit_code !== null && version.exit_code !== undefined ? ` · exit ${esc(version.exit_code)}` : ''}</span>`
      : '';
    return `<tr>
      <td><b>v${esc(version.version)}</b></td>
      <td><code class="version-image" title="${esc(version.image)}">${esc(version.image)}</code><span class="version-commit" title="${esc(version.commit_sha || '')}">${commit}</span></td>
      <td><span class="status-badge ${statusClass}"><i aria-hidden="true"></i>${esc(statusNames[version.status] || version.status)}</span>${failureDetails}</td>
      <td>${timing}</td>
      <td><span class="version-duration">${esc(formatDuration(version.started_at, version.finished_at))}</span></td>
      <td class="align-right">${action}</td>
    </tr>`;
  }).join('');
  updateHeader(state.deployment);
}

function renderLogSummary() {
  const deployment = state.deployment;
  if (!deployment) return;
  const current = (state.summary && state.summary.current)
    || activeVersion()
    || (deployment.active_version ? { version: deployment.active_version, image: deployment.app_image } : null);
  const failed = state.summary && state.summary.failed;
  let html = `<article class="summary-card">
    <h4>Current version</h4>
    <strong>${current ? `v${esc(current.version)}` : 'No active version'}</strong>
    <p>${current ? esc(current.image) : 'A healthy release will appear here.'}</p>
    ${current && current.commit_sha ? `<p>Commit <code>${esc(current.commit_sha.slice(0, 7))}</code></p>` : ''}
  </article>`;
  if (failed) {
    html += `<article class="summary-card failure">
      <h4>Latest failed attempt</h4>
      <strong>v${esc(failed.version)} · ${esc(failed.failed_stage || 'Unknown stage')}</strong>
      <p>${esc(failed.error_category || 'Unclassified')} · exit ${esc(failed.exit_code ?? '—')}</p>
      ${failed.log_tail ? `<pre>${esc(failed.log_tail)}</pre>` : ''}
    </article>`;
  } else {
    html += `<article class="summary-card">
      <h4>Latest attempt</h4>
      <strong>${state.summaryError ? 'Summary could not be loaded' : 'No failed attempt recorded'}</strong>
      <p>${state.summaryError ? esc(state.summaryError) : 'Health and deployment activity are shown in the log below.'}</p>
    </article>`;
  }
  $('detail-log-summary').innerHTML = html;
}

function renderLogs() {
  const logs = state.logs || [];
  $('show-logs-btn').hidden = logs.length <= 40;
  $('show-logs-btn').textContent = state.logLimit > 40 ? 'Show latest 40' : 'Show 200 lines';
  if (state.logError) {
    $('log-box').textContent = `Could not load logs: ${state.logError}`;
    state.logMarkup = '';
    return;
  }
  const visible = logs.slice(-state.logLimit);
  const markup = visible.map((log) => {
    const success = /^Live at/.test(log.message);
    const level = success ? 'success' : (allowedLogLevels.has(log.level) ? log.level : 'info');
    const cls = success || level === 'success' ? 'ok' : level;
    const label = success ? 'SUCCESS' : level.toUpperCase();
    const time = new Date(log.created_at).toLocaleTimeString();
    return `<div class="ln"><time>[${esc(time)}]</time><span class="lv ${cls}">${label}</span><span>${esc(log.message)}</span></div>`;
  }).join('') || '<div class="ln"><time></time><span class="lv">INFO</span><span>No logs yet.</span></div>';
  if (markup !== state.logMarkup) {
    state.logMarkup = markup;
    $('log-box').innerHTML = markup;
    if (state.autoScroll) $('log-box').scrollTop = $('log-box').scrollHeight;
  }
}

function renderActions() {
  if (!state.deployment) return;
  updateHeader(state.deployment);
}

function activateTab(tab, push = false, focus = false) {
  const next = ['overview', 'deploys', 'logs'].includes(tab) ? tab : 'overview';
  if (push && next !== state.activeTab) history.pushState(null, '', `${location.pathname}${location.search}#${next}`);
  state.activeTab = next;
  ['overview', 'deploys', 'logs'].forEach((name) => {
    const selected = name === next;
    const button = $(`detail-tab-${name}`);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    $(`detail-panel-${name}`).hidden = !selected;
  });
  if (focus) $(`detail-tab-${next}`).focus();
  if (next === 'deploys') void loadVersions();
  if (next === 'logs') void loadLogs();
}

async function loadSummary() {
  if (state.summaryRequest) return state.summaryRequest;
  state.summaryRequest = api(`/deployments/${deploymentId}/summary`)
    .then((summary) => {
      state.summary = summary;
      state.summaryError = '';
      renderOverview();
      renderLogSummary();
    })
    .catch((error) => {
      state.summary = null;
      state.summaryError = error.message;
      renderOverview();
      renderLogSummary();
    })
    .finally(() => {
      state.summaryRequest = null;
    });
  return state.summaryRequest;
}

async function loadVersions() {
  if (state.versionRequest) return state.versionRequest;
  state.versionRequest = api(`/deployments/${deploymentId}/versions`)
    .then((versions) => {
      state.versions = versions;
      state.versionError = '';
      state.versionMarkup = '';
      renderVersions();
      renderOverview();
      renderLogSummary();
    })
    .catch((error) => {
      state.versionError = error.message;
      state.versions = null;
      state.versionMarkup = '';
      renderVersions();
    })
    .finally(() => {
      state.versionRequest = null;
    });
  return state.versionRequest;
}

async function loadLogs() {
  if (state.logsRequest) return state.logsRequest;
  state.logsRequest = api(`/deployments/${deploymentId}/logs`)
    .then((logs) => {
      state.logs = Array.isArray(logs) ? logs.slice(-200) : [];
      state.logError = '';
      renderLogs();
    })
    .catch((error) => {
      state.logs = [];
      state.logError = error.message;
      renderLogs();
    })
    .finally(() => {
      state.logsRequest = null;
    });
  return state.logsRequest;
}

async function refresh() {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const deployment = await api(`/deployments/${deploymentId}`);
    state.deployment = deployment;
    updateHeader(deployment);
    renderOverview();
    renderLogSummary();
    await loadSummary();
    if (state.activeTab === 'deploys') await loadVersions();
    if (state.activeTab === 'logs') await Promise.all([loadVersions(), loadLogs()]);
    $('detail-error').hidden = true;
  } catch (error) {
    $('detail-error').textContent = error.message;
    $('detail-error').hidden = false;
  } finally {
    state.refreshing = false;
  }
}

function askConfirmation({ title, message, action, danger = false }) {
  const dialog = $('confirm-modal');
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  const confirmButton = $('confirm-action');
  confirmButton.textContent = action;
  confirmButton.className = `btn ${danger ? 'danger' : 'primary'}`;
  return new Promise((resolve) => {
    const onClose = () => {
      dialog.removeEventListener('close', onClose);
      resolve(dialog.returnValue === 'confirm');
    };
    dialog.addEventListener('close', onClose);
    dialog.returnValue = '';
    dialog.showModal();
    confirmButton.focus();
  });
}

async function runAction(requestedAction, requestedVersion = null) {
  const deployment = state.deployment;
  if (!deployment || state.busy) return;
  let action = requestedAction === 'retry'
    ? (['running', 'stopped'].includes(deployment.status) ? 'redeploy' : ['pending', 'failed'].includes(deployment.status) ? 'deploy' : '')
    : requestedAction;
  if (!action) return;

  let version = null;
  if (action === 'rollback') {
    version = requestedVersion === null
      ? rollbackTarget()
      : (state.versions || []).find((item) => Number(item.version) === Number(requestedVersion) && item.status === 'healthy' && !item.is_active);
    if (!version) return toast('No previous healthy version is available.', 'error');
  }
  if (action === 'delete') {
    const confirmed = await askConfirmation({
      title: 'Delete deployment?',
      message: `Delete "${deployment.name}" and its containers? This cannot be undone.`,
      action: 'Delete deployment',
      danger: true,
    });
    if (!confirmed) return;
  }
  if (action === 'rollback') {
    const confirmed = await askConfirmation({
      title: 'Roll back deployment?',
      message: `Roll back "${deployment.name}" to version ${version.version}?`,
      action: `Roll back to v${version.version}`,
    });
    if (!confirmed) return;
  }

  state.busy = true;
  renderActions();
  let deleted = false;
  try {
    if (action === 'delete') {
      await api(`/deployments/${deploymentId}`, { method: 'DELETE' });
      deleted = true;
      location.href = '/';
      return;
    }
    const path = action === 'redeploy' ? 'redeploy' : action;
    const options = { method: 'POST' };
    if (action === 'rollback') options.body = JSON.stringify({ version: Number(version.version) });
    await api(`/deployments/${deploymentId}/${path}`, options);
    toast(action === 'rollback'
      ? `Rollback to version ${version.version} has started.`
      : action === 'redeploy'
        ? `Redeployment started for "${deployment.name}".`
        : action === 'start'
          ? `"${deployment.name}" was started.`
          : action === 'stop'
            ? `"${deployment.name}" was stopped.`
            : `Deployment started for "${deployment.name}".`);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.busy = false;
    renderActions();
    if (!deleted && location.pathname === '/deployment.html') void refresh();
  }
}

function setMenuOpen(open) {
  $('avatar-menu-toggle').setAttribute('aria-expanded', String(open));
  $('avatar-menu-panel').hidden = !open;
}

async function loadMe() {
  const user = await api('/auth/me');
  const displayName = user.name || user.email || 'Account';
  $('user-name').textContent = displayName;
  $('user-email').textContent = user.email || '';
  $('avatar').textContent = displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  $('avatar-menu-toggle').setAttribute('aria-label', `Account menu for ${displayName}${user.email ? `, ${user.email}` : ''}`);
}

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

document.querySelector('.detail-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]');
  if (button) activateTab(button.dataset.tab, true);
});
document.querySelector('.detail-tabs').addEventListener('keydown', (event) => {
  const tabs = [...document.querySelectorAll('[data-tab]')];
  const index = tabs.indexOf(event.target);
  if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  activateTab(tabs[next].dataset.tab, true, true);
});
window.addEventListener('popstate', () => activateTab(location.hash.slice(1)));
window.addEventListener('hashchange', () => activateTab(location.hash.slice(1)));
$('detail-overview-content').addEventListener('click', (event) => {
  const button = event.target.closest('[data-open-tab]');
  if (button) activateTab(button.dataset.openTab, true, true);
});
$('detail-footer').addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) void runAction(button.dataset.action);
});
$('redeploy-top-btn').addEventListener('click', () => void runAction('redeploy'));
$('retry-btn').addEventListener('click', () => {
  if (!$('retry-btn').disabled) void runAction('retry');
});
$('ver-body').addEventListener('click', (event) => {
  const button = event.target.closest('[data-rollback-version]');
  if (button && !button.disabled) void runAction('rollback', button.dataset.rollbackVersion);
});
$('auto-btn').addEventListener('click', () => {
  state.autoScroll = !state.autoScroll;
  $('auto-btn').textContent = `Auto-scroll: ${state.autoScroll ? 'On' : 'Off'}`;
  $('auto-btn').setAttribute('aria-pressed', String(state.autoScroll));
});
$('show-logs-btn').addEventListener('click', () => {
  state.logLimit = state.logLimit > 40 ? 40 : 200;
  renderLogs();
});
$('copy-btn').addEventListener('click', async () => {
  try {
    const summary = $('detail-log-summary').innerText;
    await navigator.clipboard.writeText(`${summary}${summary ? '\n\n' : ''}${$('log-box').innerText}`);
    toast('Deployment logs copied.');
  } catch (error) {
    toast(`Could not copy logs: ${error.message}`, 'error');
  }
});
$('confirm-action').addEventListener('click', () => $('confirm-modal').close('confirm'));
$('confirm-cancel').addEventListener('click', () => $('confirm-modal').close('cancel'));
$('confirm-close').addEventListener('click', () => $('confirm-modal').close('cancel'));
$('confirm-modal').addEventListener('cancel', (event) => {
  event.preventDefault();
  $('confirm-modal').close('cancel');
});
$('avatar-menu-toggle').addEventListener('click', () => {
  const open = $('avatar-menu-toggle').getAttribute('aria-expanded') !== 'true';
  setMenuOpen(open);
  if (open) $('settings-btn').focus();
});
$('avatar-menu-toggle').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    setMenuOpen(true);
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
    setMenuOpen(false);
    $('avatar-menu-toggle').focus();
  }
});
$('settings-btn').addEventListener('click', () => {
  location.href = '/?settings=1';
});
$('logout-btn').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    location.href = '/login.html#signin';
  }
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.avatar-menu')) setMenuOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('avatar-menu-toggle').getAttribute('aria-expanded') === 'true') {
    setMenuOpen(false);
    $('avatar-menu-toggle').focus();
  }
});

if (!Number.isSafeInteger(deploymentId) || deploymentId < 1) {
  $('detail-error').textContent = 'This deployment link is invalid. Return to your deployments and choose an application.';
  $('detail-error').hidden = false;
  $('detail-title').textContent = 'Deployment not found';
  $('breadcrumb-name').textContent = 'Not found';
  $('detail-footer').hidden = true;
} else {
  activateTab(state.activeTab);
  void refresh();
  loadMe().catch((error) => toast(error.message, 'error'));
  void health();
  setInterval(() => {
    void refresh();
    void health();
  }, 2000);
}
