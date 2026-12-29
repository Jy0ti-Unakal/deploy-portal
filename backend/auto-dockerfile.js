const fs = require('fs');
const path = require('path');

const ENTRYPOINTS = ['server.js', 'app.js', 'index.js'];

function createNodeDockerfile(projectDir) {
  const packagePath = path.join(projectDir, 'package.json');
  if (!fs.existsSync(packagePath)) return null;

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  } catch {
    return null;
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null;

  const startScript = manifest.scripts && manifest.scripts.start;
  let command;
  if (typeof startScript === 'string' && startScript.trim()) {
    command = ['npm', 'start'];
  } else {
    const main = typeof manifest.main === 'string' ? manifest.main : '';
    const entrypoint = [main, ...ENTRYPOINTS]
      .map((file) => file.replace(/^\.[\\/]/, ''))
      .find((file) => {
        if (!file || path.isAbsolute(file)) return false;
        const resolved = path.resolve(projectDir, file);
        return resolved.startsWith(path.resolve(projectDir) + path.sep) && fs.existsSync(resolved);
      });
    if (!entrypoint) return null;
    command = ['node', entrypoint.replace(/\\/g, '/')];
  }

  return [
    'FROM node:20-alpine',
    'WORKDIR /app',
    'COPY package*.json ./',
    'RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi',
    'COPY . .',
    'RUN npm run build --if-present && npm prune --omit=dev',
    'ENV NODE_ENV=production',
    'ENV PORT=3000',
    'EXPOSE 3000',
    `CMD ${JSON.stringify(command)}`,
    '',
  ].join('\n');
}

module.exports = createNodeDockerfile;
