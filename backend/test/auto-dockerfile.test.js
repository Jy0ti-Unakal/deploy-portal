const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const createNodeDockerfile = require('../auto-dockerfile');

function withProject(files, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-portal-auto-dockerfile-'));
  try {
    for (const [file, contents] of Object.entries(files)) {
      const target = path.join(dir, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('generates a Node Dockerfile for an npm start project', () => {
  withProject({
    'package.json': JSON.stringify({ scripts: { start: 'node server.js' } }),
    'package-lock.json': '{}',
  }, (dir) => {
    const dockerfile = createNodeDockerfile(dir);
    assert.match(dockerfile, /FROM node:20-alpine/);
    assert.match(dockerfile, /npm ci/);
    assert.match(dockerfile, /EXPOSE 3000/);
    assert.match(dockerfile, /CMD \["npm","start"\]/);
  });
});

test('uses a detected Node entrypoint when no npm start script exists', () => {
  withProject({
    'package.json': JSON.stringify({ main: 'src/server.js' }),
    'src/server.js': 'module.exports = {};',
  }, (dir) => {
    const dockerfile = createNodeDockerfile(dir);
    assert.match(dockerfile, /CMD \["node","src\/server.js"\]/);
  });
});

test('does not guess how to build unsupported or malformed projects', () => {
  withProject({}, (dir) => assert.equal(createNodeDockerfile(dir), null));
  withProject({ 'package.json': '{ invalid json' }, (dir) => {
    assert.equal(createNodeDockerfile(dir), null);
  });
  withProject({ 'package.json': JSON.stringify({ scripts: {} }) }, (dir) => {
    assert.equal(createNodeDockerfile(dir), null);
  });
});

test('does not allow a package main entrypoint to escape the project folder', () => {
  withProject({
    'package.json': JSON.stringify({ main: '../outside.js' }),
    'server.js': 'module.exports = {};',
  }, (dir) => {
    assert.match(createNodeDockerfile(dir), /CMD \["node","server.js"\]/);
  });
});
