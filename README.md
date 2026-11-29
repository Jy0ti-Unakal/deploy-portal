# Self-Service Deployment Portal

A web dashboard where clicking **Deploy** provisions an isolated app + PostgreSQL
container pair, assigns free ports, and streams live status and logs.

## Architecture

```
 Browser (HTML/JS dashboard, polls every 2s)
        │  fetch()
        ▼
 Express API (Node.js)  ──────►  PostgreSQL (deploy_portal)
        │                         deployments, deployment_logs
        │  Dockerode
        ▼
 Docker Engine
   ├─ <name>-net   private network (isolation)
   ├─ <name>-db    postgres:16-alpine   → host port 55xx
   └─ <name>-app   nginx:alpine         → host port 80xx
```

## Prerequisites

- Node.js 18+
- PostgreSQL 16+ (running locally)
- Docker Desktop (running)

## Setup

1. Create the database and tables:
   ```
   psql -U postgres -c "CREATE DATABASE deploy_portal;"
   psql -U postgres -d deploy_portal -f backend/db/schema.sql
   ```
2. Create `backend/.env`:
   ```
   PORT=3000
   DB_HOST=localhost
   DB_PORT=5432
   DB_USER=postgres
   DB_PASSWORD=your_password
   DB_NAME=deploy_portal
   ```
3. Install and run:
   ```
   cd backend
   npm install
   npm run dev
   ```
4. Pre-download images (avoids slow first deploy):
   ```
   docker pull postgres:16-alpine
   docker pull nginx:alpine
   ```
5. Open http://localhost:3000

## API

| Method | Route | Purpose |
|---|---|---|
| POST | /api/deployments | create record |
| GET | /api/deployments | list all |
| GET | /api/deployments/:id/logs | logs for one |
| PATCH | /api/deployments/:id | update status |
| POST | /api/deployments/:id/deploy | provision containers (202, async) |
| POST | /api/deployments/:id/stop | stop containers |
| POST | /api/deployments/:id/start | restart containers |
| DELETE | /api/deployments/:id | remove containers + record |

## Design notes

- Parameterized queries (`$1`) prevent SQL injection.
- DB constraints (UNIQUE, CHECK, FK) are the safety net behind API validation.
- Failed deploys roll back all containers and free their ports.
- Interrupted deploys are marked `failed` on server restart.

## Known limitations

- Generated DB passwords are stored in plain text (demo only).
- Polling instead of WebSockets.
- Deploys run in-process, not in a job queue.