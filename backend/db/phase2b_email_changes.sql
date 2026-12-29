-- Phase 2b: pending email changes (verification links)
-- Safe to run on the live database; it only adds a new table.
-- Run:  psql -U postgres -d deploy_portal -f phase2b_email_changes.sql

BEGIN;

CREATE TABLE IF NOT EXISTS email_changes (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    new_email   VARCHAR(254) NOT NULL,
    token_hash  VARCHAR(64) NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_changes_user ON email_changes(user_id);

COMMIT;

-- Check (read-only): should list the columns above
\d email_changes