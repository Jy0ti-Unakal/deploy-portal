function classifyDeploymentError(err, fallbackStage) {
  const stage = String(err.stage || fallbackStage || '').toLowerCase();
  const text = `${err.message || ''}\n${err.logTail || err.output || ''}`.toLowerCase();

  if (
    stage === 'clone' ||
    /git clone|repository not found|authentication failed|permission denied|no dockerfile/.test(text)
  ) return 'SOURCE_OR_AUTH';

  if (
    stage === 'build' ||
    /docker build|failed to solve|npm err|pip install|package install|base image|pull access denied|manifest unknown/.test(text)
  ) return 'BUILD_OR_DEP';

  if (
    stage === 'provision' ||
    /address already in use|port is already allocated|port bind|missing expose|invalid configuration|no exposed port/.test(text)
  ) return 'CONFIG_OR_PORT';

  if (err.crashed === true || (stage === 'health' && Number.isInteger(err.exitCode) && err.exitCode !== 0)) {
    return 'RUNTIME_CRASH';
  }
  if (stage === 'health' || /health check failed|did not respond within/.test(text)) return 'HEALTH_GATE_FAIL';
  if (stage === 'promote') return 'CONFIG_OR_PORT';
  return null;
}

module.exports = classifyDeploymentError;
