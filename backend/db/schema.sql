-- Drop in reverse order (child first) so this file can be re-run safely
DROP TABLE IF EXISTS deployment_logs;
DROP TABLE IF EXISTS deployments;

CREATE TABLE deployments (
    id                SERIAL PRIMARY KEY,
    name              VARCHAR(50)  NOT NULL UNIQUE
                      CHECK (name ~ '^[a-z0-9-]+$'),
    app_image         VARCHAR(200) NOT NULL DEFAULT 'nginx:alpine',
    app_port          INTEGER UNIQUE
                      CHECK (app_port BETWEEN 1024 AND 65535),
    db_port           INTEGER UNIQUE
                      CHECK (db_port BETWEEN 1024 AND 65535),
    status            VARCHAR(20)  NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','deploying','running','stopped','failed')),
    app_container_id  VARCHAR(100),
    db_container_id   VARCHAR(100),
    db_password       VARCHAR(64),
    environment       VARCHAR(20)  NOT NULL DEFAULT 'dev'
                      CHECK (environment IN ('dev','staging','production')),
                      repo_url VARCHAR(300),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE deployment_logs (
    id             SERIAL PRIMARY KEY,
    deployment_id  INTEGER NOT NULL
                   REFERENCES deployments(id) ON DELETE CASCADE,
    level          VARCHAR(10) NOT NULL DEFAULT 'info'
                   CHECK (level IN ('info','warn','error')),
    message        TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);



-- Speeds up "get all logs for deployment X"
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