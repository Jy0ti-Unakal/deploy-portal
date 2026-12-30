-- Fresh install only. This DROPs tables, so never run it on a database you want to keep.
-- (On your live database, use the migration files instead.)
DROP TABLE IF EXISTS email_changes;
DROP TABLE IF EXISTS password_resets;
DROP TABLE IF EXISTS deployment_versions;
DROP TABLE IF EXISTS deployment_logs;
DROP TABLE IF EXISTS deployments;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
    id             SERIAL PRIMARY KEY,
    email          VARCHAR(254) NOT NULL UNIQUE,
    password_hash  VARCHAR(100) NOT NULL,
    full_name      VARCHAR(100),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE deployments (
    id                SERIAL PRIMARY KEY,
    user_id           INTEGER      NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name              VARCHAR(50)  NOT NULL UNIQUE CHECK (name ~ '^[a-z0-9-]+$'),
    app_image         VARCHAR(200) NOT NULL DEFAULT 'nginx:alpine',
    app_port          INTEGER UNIQUE CHECK (app_port BETWEEN 1024 AND 65535),
    db_port           INTEGER UNIQUE CHECK (db_port BETWEEN 1024 AND 65535),
    status            VARCHAR(20)  NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','deploying','running','stopped','failed')),
    deploy_stage      VARCHAR(20)
                      CHECK (deploy_stage IS NULL OR deploy_stage IN
                             ('queued','clone','build','provision','health','promote','live','failed')),
    deploy_stage_at   TIMESTAMPTZ,
    app_container_id  VARCHAR(100),
    db_container_id   VARCHAR(100),
    db_password       VARCHAR(64),
    environment       VARCHAR(20)  NOT NULL DEFAULT 'dev'
                      CHECK (environment IN ('dev','staging','production')),
    repo_url          VARCHAR(300),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_deployments_user ON deployments(user_id);

CREATE TABLE deployment_logs (
    id             SERIAL PRIMARY KEY,
    deployment_id  INTEGER NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
    level          VARCHAR(10) NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
    message        TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_logs_deployment ON deployment_logs(deployment_id);

CREATE TABLE deployment_versions (
    id             SERIAL PRIMARY KEY,
    deployment_id  INTEGER NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
    version        INTEGER NOT NULL,
    image          VARCHAR(200) NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'in_progress'
                   CHECK (status IN ('in_progress','success','failed')),
    started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at    TIMESTAMPTZ,
    UNIQUE (deployment_id, version)
);
CREATE INDEX idx_versions_deployment ON deployment_versions(deployment_id);

CREATE TABLE password_resets (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  VARCHAR(64) NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE email_changes (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    new_email   VARCHAR(254) NOT NULL,
    token_hash  VARCHAR(64) NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_email_changes_user ON email_changes(user_id);