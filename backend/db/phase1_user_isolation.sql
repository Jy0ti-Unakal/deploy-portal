-- Phase 1: per-user isolation
-- Safe to run on the live database. Runs as one transaction: if anything fails, nothing changes.
-- Run:  psql -U postgres -d deploy_portal -f phase1_user_isolation.sql

BEGIN;

-- 1. Add the column (nullable first, so existing rows are allowed during the migration)
ALTER TABLE deployments
  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE RESTRICT;

-- 2. Give every existing deployment to your account
UPDATE deployments
   SET user_id = (SELECT id FROM users WHERE email = 'jyotiunkal412@gmail.com')
 WHERE user_id IS NULL;

-- 3. Make it mandatory. If your email was not found, rows still have NULL,
--    this line fails, and the whole transaction rolls back (nothing is changed).
ALTER TABLE deployments ALTER COLUMN user_id SET NOT NULL;

-- 4. Index for the "WHERE user_id = ..." filter used by every route
CREATE INDEX IF NOT EXISTS idx_deployments_user ON deployments(user_id);

COMMIT;

-- Check the result (read-only)
SELECT d.id, d.name, d.user_id, u.email
  FROM deployments d JOIN users u ON u.id = d.user_id
 ORDER BY d.id;