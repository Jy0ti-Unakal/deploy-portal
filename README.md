# Self-Service Deployment Portal

A web dashboard where a signed-in user can deploy an application from a public GitHub
repository with its own isolated PostgreSQL database. The portal builds, provisions,
health-checks and records each release. Failed redeployments roll back automatically.

## Features

- **Sign-in required**: register, login, logout, forgot and reset password
- **Build from GitHub**: clone a public repo and build a versioned image (`name:vN`) from its Dockerfile, or generate one for supported npm-based Node.js projects
- **GitHub-only creation flow**: new deployments are created from a public repository
- **Isolation**: every deployment gets its own network, PostgreSQL container and generated password
- **Health checks**: a deployment becomes `running` only after the app answers over HTTP
- **Version history**: every deploy, redeploy and rollback is recorded
- **Rollback**: automatic when an update fails its health check, or one click from the history
- **Live logs and status**: refreshed every 2 seconds
- **Failure handling**: unhealthy candidates are quarantined while the previous active release stays in service

## Architecture

```
 Browser (HTML/CSS/JS dashboard, polls every 2s)
        |  fetch()
        v
 Express API (Node.js) ------> PostgreSQL (deploy_portal)
   auth middleware               deployments, deployment_logs,
        |                        deployment_versions, users, password_resets
        |  git, docker build, Dockerode
        v
 Docker Engine
   +- <name>-net   private network
   +- <name>-db    postgres:16-alpine
   +- <name>-app   active built image
   +- <name>-cand-vN isolated candidate during release checks
```

## Deploy flow

```
Create & Deploy -> validate GitHub URL -> status deploying (HTTP 202, runs in background)
 -> [clone repo -> use its Dockerfile or generate one for a supported Node.js project -> docker build name:vN]
 -> create/reuse private network and DB -> start isolated candidate on a temporary localhost port
 -> health check -> promote candidate to app port + record healthy version
 Candidate failure -> stop and quarantine candidate; keep the previous active release
```

## Requirements

- Node.js 18 or newer
- PostgreSQL 16 or newer, running locally
- Docker Desktop, running
- Git

## Setup

1. Create the database and tables (fresh install only):
   ```
   psql -U postgres -c "CREATE DATABASE deploy_portal;"
   psql -U postgres -d deploy_portal -f backend/db/schema.sql
   ```
   For an existing installation, back up the database, then apply the stage-tracking migration
   from the repository root before restarting the backend:
   ```
   psql -U postgres -d deploy_portal -f backend\db\phase5_deploy_stage.sql
   ```
2. Copy `backend/.env.example` to `backend/.env` and fill in your values.
   Generate `JWT_SECRET` with:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Install and start:
   ```
   cd backend
   npm install
   npm start
   ```
4. Pre-download images to avoid slow first deploys:
   ```
   docker pull postgres:16-alpine
   docker pull nginx:alpine
   docker pull node:20-alpine
   ```
5. Open http://localhost:3000, create an account, and sign in.

Optional: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` to deliver
password-reset links, password-change security notices, and email-change verification links.
Without SMTP, links and notices are printed in the server terminal only when not running in
production; production responses report that delivery was unavailable without exposing reset
tokens.

## Release safety

Deployments build or pull the requested image, start an isolated candidate on a temporary
loopback port, and require an HTTP health check before replacing the active app container.
Failed candidates are stopped and quarantined, with the most recent three retained for inspection.
Redeploys and rollbacks keep the previous active release until promotion passes its health check.

## What your app needs to be deployable

- A public GitHub repository
- Either a `Dockerfile` in the repository root, or an npm-based Node.js project the portal can detect
- For generated Node Dockerfiles: a `package.json` with an `npm start` script, or a detectable `main`/`server.js`/`app.js`/`index.js` entrypoint
- Generated Node images use Node 20, set `PORT=3000`, and expose port 3000
- An HTTP server listening on `0.0.0.0`
- The database address arrives in the `DATABASE_URL` environment variable

The portal does not guess a build for unsupported projects. Add a root Dockerfile for other
languages, package managers, or custom build/start commands. A repository Dockerfile always
takes precedence over automatic Node.js Dockerfile generation.

## API

All `/api/deployments` routes require a signed-in session.

| Method | Route | Purpose |
|---|---|---|
| POST | /api/auth/register | create account |
| POST | /api/auth/login | sign in |
| POST | /api/auth/logout | sign out |
| GET | /api/auth/me | current user |
| POST | /api/auth/forgot | request a reset link |
| POST | /api/auth/reset | set a new password |
| POST | /api/deployments | create (name, repo_url) |
| GET | /api/deployments | list all |
| GET | /api/deployments/:id | one deployment |
| GET | /api/deployments/:id/logs | logs |
| GET | /api/deployments/:id/versions | version history |
| POST | /api/deployments/:id/deploy | provision (202, async) |
| GET | /api/deployments/:id/summary | current release and latest failure |
| POST | /api/deployments/:id/redeploy | rebuild from saved source |
| POST | /api/deployments/:id/rollback | return to an earlier version |
| POST | /api/deployments/:id/stop | stop containers |
| POST | /api/deployments/:id/start | restart containers |
| DELETE | /api/deployments/:id | remove containers and record |
| GET | /api/health | service check (public) |

## Security and design notes

- Passwords are hashed with bcrypt; sessions use signed, HttpOnly cookies
- Reset tokens are random, stored only as hashes, expire in 30 minutes and work once
- Parameterized SQL (`$1`) prevents SQL injection
- `git` and `docker` run through `execFile` with argument lists, never a shell string
- Repo URLs must match `https://github.com/user/repo`; image names are validated
- Status changes are atomic, so a double-click cannot start two deploys
- Ports are checked against the database and the operating system
- Updates replace only the app container, so the database keeps its data
- Deploys interrupted by a server restart are marked `failed` on startup

## Known limitations

- Runs on localhost only (hosting would need a server, HTTPS and a reverse proxy)
- Generated database passwords are stored in plain text (demo only)
- No login rate limiting; registration email verification is not required
- Public repositories only
- Polling instead of WebSockets; deploys run in-process, with no job queue
- The proposal mentioned Kubernetes and React; this version uses Docker and vanilla JavaScript

## Screenshots and UI notes

Screenshots are not checked into the repository because dashboard content can include
account-specific deployment names, URLs, and logs. For a presentation, capture the public
landing page, combined sign-in/create-account page, deployments dashboard, and dedicated
deployment details page after replacing private account or repository details with safe demo data.

- The interface uses an original cloud/release mark, system fonts, inline SVG icons, and a
  responsive light theme with an optional dark theme.
- The selected theme is stored locally in the browser as a display preference; it does not
  contain account or deployment credentials.
- Sign in and account creation share one welcome page; the deployments dashboard stays focused
  on the project list and creation flow.
- Each deployment opens a dedicated details page with Overview, Deploys, and Logs sections.
- Starting a deploy, redeploy, or rollback opens a progress page that polls the recorded release
  stage and recent logs; it reports health-check failures while retaining the existing release.
- Visitors see the landing page at `/`; signed-in users see the dashboard at the same route.
- The landing page describes the local Docker workflow and does not claim public hosting or HTTPS.

## Future work

WebSockets for live logs, a job queue, encrypted secrets, private repo support, resource limits
per container, a promote-to-production button, and cloud hosting.