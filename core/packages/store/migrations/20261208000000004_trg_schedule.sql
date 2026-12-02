-- Up Migration
-- v1.x TRG, the clock half (docs/poc/plan-v1.x.md §4 "TRG"; V1x contracts design D4, §6). Forward
-- only. What `v1x-wave23`'s `20261210000000000_trg.sql` held beyond v0.8's agentic defence port
-- (`20261208000000000_trg.sql`, which created `hook_deliveries`, `alert_events` and `runs_form`):
-- the `schedules` table and `runs_form`'s `schedule` arm (plan-v0.8-security §3 step 7). Empty while
-- `DeployConfig.schedules` is absent (no clock tick runs; inv-X-1).

-- When a scheduled lane last fired for an app (the clock's catch-up: one firing per missed window),
-- and the `schedule` run that firing queued (null: the first sight, which fires nothing). A run's
-- lane name is read here (`runs.lane` records the lane kind, `maintenance`); the clock queues no new
-- run while this one is live. (v1.x wave 1 wiring: `run_id` added in place, the file is unreleased.)
CREATE TABLE schedules (
  app text NOT NULL CHECK (app ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  lane text NOT NULL CHECK (lane ~ '^[a-z][a-z0-9-]{0,31}$'),
  last_fired_at timestamptz NOT NULL,
  run_id uuid UNIQUE REFERENCES runs (id),
  PRIMARY KEY (app, lane)
);
REVOKE ALL ON schedules FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON schedules TO asf_service;

-- ---- runs: the `schedule` arm (a scan lane on its clock: no work item, no brief) ----
ALTER TABLE runs DROP CONSTRAINT runs_form;
ALTER TABLE runs
  ADD CONSTRAINT runs_form CHECK (
    CASE
      WHEN trigger = 'replay'
        THEN replay_set_id IS NOT NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL AND head_sha IS NULL
      WHEN trigger = 'alert'
        THEN replay_set_id IS NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL
      WHEN trigger = 'schedule'
        THEN replay_set_id IS NULL AND work_item_id IS NULL AND brief_id IS NULL
      ELSE replay_set_id IS NULL AND work_item_id IS NOT NULL AND brief_id IS NOT NULL AND branch IS NOT NULL
    END
  );
