-- Phase 5: persist the active deployment stage for the progress page.
-- Safe to run on the live database after taking a backup.
-- Run: psql -U postgres -d deploy_portal -f backend\db\phase5_deploy_stage.sql

BEGIN;

ALTER TABLE deployments
  ADD COLUMN IF NOT EXISTS deploy_stage VARCHAR(20),
  ADD COLUMN IF NOT EXISTS deploy_stage_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'deployments'::regclass
       AND conname = 'deployments_deploy_stage_check'
  ) THEN
    ALTER TABLE deployments
      ADD CONSTRAINT deployments_deploy_stage_check
      CHECK (deploy_stage IS NULL OR deploy_stage IN
             ('queued','clone','build','provision','health','promote','live','failed'));
  END IF;
END $$;

COMMIT;

-- Check (read-only)
SELECT id, name, status, deploy_stage, deploy_stage_at
  FROM deployments
 ORDER BY id;
