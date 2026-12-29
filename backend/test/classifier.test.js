const test = require('node:test');
const assert = require('node:assert/strict');
const classifyDeploymentError = require('../classifier');

test('classifies source, build, and configuration failures by stage', () => {
  assert.equal(classifyDeploymentError({ message: 'git clone failed' }, 'clone'), 'SOURCE_OR_AUTH');
  assert.equal(classifyDeploymentError({ message: 'npm ERR! dependency failed' }, 'build'), 'BUILD_OR_DEP');
  assert.equal(classifyDeploymentError({ message: 'port is already allocated' }, 'promote'), 'CONFIG_OR_PORT');
});

test('distinguishes candidate crashes from a live but unhealthy candidate', () => {
  assert.equal(classifyDeploymentError({ message: 'container exited', crashed: true }, 'health'), 'RUNTIME_CRASH');
  assert.equal(classifyDeploymentError({ message: 'health check timed out' }, 'health'), 'HEALTH_GATE_FAIL');
  assert.equal(classifyDeploymentError({ message: 'Health check failed during promotion' }, 'promote'), 'HEALTH_GATE_FAIL');
});

test('does not invent a category for an unknown stage', () => {
  assert.equal(classifyDeploymentError({ message: 'unexpected failure' }, 'unknown'), null);
});
