# Self-Service Deployment Portal

A web dashboard where one click deploys an application with its own isolated PostgreSQL
database. Paste a GitHub repository (or a Docker image name), choose an environment, and the
portal builds, provisions, health-checks and records the release. Failed updates roll back
automatically.

## Features

- **Sign-in required**: register, login, logout, forgot and reset password
- **Build from GitHub**: clone a public repo, build a versioned image (`name:vN`) from its Dockerfile
- **Or deploy a Docker image** from Docker Hub
- **Isolation**: every deployment gets its own network, PostgreSQL container and generated password
- **Environments**: dev, staging and production
- **Health checks**: a deployment becomes `running` only after the app answers over HTTP
- **Version history**: every deploy, update, rebuild and rollback is recorded
- **Rollback**: automatic when an update fails its health check, or one click from the history
- **Live logs and status**: refreshed every 2 seconds
- **Failure handling**: failed deploys remove their containers and free their ports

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
   +- <name>-app   built image (or chosen image)
```

## Deploy flow

```
Create & Deploy -> validate input -> status deploying (HTTP 202, runs in background)
 -> [clone repo -> check Dockerfile -> docker build name:vN]
 -> pick free ports -> create private network -> start DB -> start app
 -> health check -> running + version recorded as success
 Any failure -> cleanup, version recorded as failed
 Update or Rebuild failure -> automatic rollback to the last successful version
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

Optional: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`, and run
`npm install nodemailer`, to send real password-reset emails. Without SMTP, the reset link is
printed in the server terminal (development only).

## What your app needs to be deployable

- A public GitHub repository, or a Docker Hub image name
- A file named exactly `Dockerfile` in the repository root
- An `EXPOSE <port>` line in that Dockerfile (the portal reads it)
- An HTTP server listening on `0.0.0.0`
- The database address arrives in the `DATABASE_URL` environment variable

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
| POST | /api/deployments | create (name, image or repo_url, environment) |
| GET | /api/deployments | list all |
| GET | /api/deployments/:id | one deployment |
| GET | /api/deployments/:id/logs | logs |
| GET | /api/deployments/:id/versions | version history |
| POST | /api/deployments/:id/deploy | provision (202, async) |
| POST | /api/deployments/:id/update | swap to a new image |
| POST | /api/deployments/:id/rebuild | rebuild from the repo |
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
- No login rate limiting and no email verification
- Public repositories only
- Polling instead of WebSockets; deploys run in-process, with no job queue
- The proposal mentioned Kubernetes and React; this version uses Docker and vanilla JavaScript

## Future work

WebSockets for live logs, a job queue, encrypted secrets, private repo support, resource limits
per container, a promote-to-production button, and cloud hosting.