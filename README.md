# Self-Service Deployment Portal

A web dashboard where one click deploys an app with its own isolated PostgreSQL
database. It builds from a GitHub repo or a Docker image, health-checks the result,
keeps a version history, and rolls back automatically or on demand.

## Features

- **One-click deploy**: app container + dedicated PostgreSQL container on a private Docker network
- **GitHub to build to deploy**: paste a repo URL, the portal clones it, builds a versioned image, and deploys it
- **Environments**: dev, staging, production, each fully isolated
- **Health checks**: a deployment only becomes `running` after the app answers over HTTP
- **Version history**: every deploy, update, and rollback is recorded
- **Rollback**: automatic when an update fails its health check, and one-click from the history table
- **Live status and logs**: polled every 2 seconds
- **Failure handling**: failed deploys remove their containers and free their ports

## Architecture

```
 Browser (HTML/JS dashboard, polls every 2s)
        |  fetch()
        v
 Express API (Node.js) -----> PostgreSQL (deploy_portal)
        |                      deployments, deployment_logs, deployment_versions
        |  git, docker build, Dockerode
        v
 Docker Engine
   +- <name>-net   private network
   +- <name>-db    postgres:16-alpine
   +- <name>-app   built image or chosen image
```

## Deploy flow

```
Deploy -> [clone repo -> check Dockerfile -> docker build name:vN]
       -> create network -> start DB -> start app -> health check
       -> running + version recorded as success
          (any failure -> cleanup, version recorded as failed)
Update/Rebuild failure -> automatic rollback to the last successful version
```

## Prerequisites

- Node.js 18+
- PostgreSQL 16+ (running locally)
- Docker Desktop (running)
- Git

## Setup

1. Create the database and tables:
   ```
   psql -U postgres -c "CREATE DATABASE deploy_portal;"
   psql -U postgres -d deploy_portal -f backend/db/schema.sql
   ```
2. Copy `backend/.env.example` to `backend/.env` and set `DB_PASSWORD`.
3. Install and run:
   ```
   cd backend
   npm install
   npm start
   ```
4. Pre-download images (avoids slow first deploys):
   ```
   docker pull postgres:16-alpine
   docker pull nginx:alpine
   docker pull node:20-alpine
   ```
5. Open http://localhost:3000

## API

| Method | Route | Purpose |
|---|---|---|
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

## Design notes

- Parameterized queries (`$1`) prevent SQL injection.
- `git` and `docker` run via `execFile` with argument lists, never a shell string.
- Repo URLs must match `https://github.com/user/repo`.
- Database constraints (UNIQUE, CHECK, FK) back up the API validation.
- Updates replace only the app container, so the database keeps its data.
- Deploys interrupted by a server restart are marked `failed` on startup.

## Known limitations

- Only public GitHub repos; deployed apps must listen on one HTTP port
- Generated DB passwords are stored in plain text (demo only)
- No login: anyone who can reach the portal can deploy
- Polling instead of WebSockets; deploys run in-process, not in a job queue
- Runs on localhost only