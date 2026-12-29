-- Phase 3: version tracking for Redeploy, Rollback and the Logs modal
-- Safe to run on the live database. One transaction: if anything fails, nothing changes.
-- Run:  psql -U postgres -d deploy_portal -f phase3_versions.sql
-- (The deployments.environment column is left in place with its default, as decided.)

BEGIN;

-- 1. New columns on deployment_versions
ALTER TABLE deployment_versions
  ADD COLUMN IF NOT EXISTS commit_sha      VARCHAR(40),
  ADD COLUMN IF NOT EXISTS failed_stage    VARCHAR(20),
  ADD COLUMN IF NOT EXISTS error_category  VARCHAR(30),
  ADD COLUMN IF NOT EXISTS exit_code       INTEGER,
  ADD COLUMN IF NOT EXISTS log_tail        TEXT,
  ADD COLUMN IF NOT EXISTS promoted_at     TIMESTAMPTZ;

-- 2. Drop the old status CHECK (found by looking at the table, so its name does not matter)
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'deployment_versions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE deployment_versions DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

-- 3. "success" is now called "healthy"
UPDATE deployment_versions
   SET status = 'healthy',
       promoted_at = COALESCE(promoted_at, finished_at, started_at)
 WHERE status = 'success';

-- 4. Widened status values (staged, quarantined and rolled_back are used by the Phase 4 release gate)
ALTER TABLE deployment_versions
  ADD CONSTRAINT deployment_versions_status_check
  CHECK (status IN ('in_progress','staged','healthy','failed','quarantined','rolled_back'));

-- 5. New columns on deployments
ALTER TABLE deployments
  ADD COLUMN IF NOT EXISTS active_version        INTEGER,
  ADD COLUMN IF NOT EXISTS last_healthy_version  INTEGER;

-- 6. Fill them in for existing deployments
UPDATE deployments d SET
  last_healthy_version = (SELECT MAX(v.version) FROM deployment_versions v
                           WHERE v.deployment_id = d.id AND v.status = 'healthy'),
  active_version = COALESCE(
    (SELECT v.version FROM deployment_versions v
      WHERE v.deployment_id = d.id AND v.status = 'healthy' AND v.image = d.app_image
      ORDER BY v.version DESC LIMIT 1),
    (SELECT MAX(v.version) FROM deployment_versions v
      WHERE v.deployment_id = d.id AND v.status = 'healthy'))
WHERE d.active_version IS NULL;

COMMIT;

-- Check (read-only)
SELECT id, name, status, active_version, last_healthy_version FROM deployments ORDER BY id;
SELECT deployment_id, version, status, commit_sha FROM deployment_versions ORDER BY deployment_id, version;