-- Up Migration
-- v0.8 agentic defence (docs/poc/plan-v0.8-security.md §3, §4): TRG's alert half, ported from
-- `v1x-wave23`'s `20261210000000000_trg.sql` without `schedules` and without `runs_form`'s
-- `schedule` arm (schedule lanes stay v1.x). Forward only. The replay ledger of the inbound
-- endpoint and one row per accepted alert delivery. Every table is empty while no hook source
-- exists (`DeployConfig.hooks` absent; inv-X-1). No delivery body is ever stored (TRG-2, TRG-5):
-- only the configured source name, the delivery ID and the fixed-shape fields (TRG-1).

-- The replay ledger (`TriggerStore.claimHookDelivery`): one row per source and key (a delivery ID,
-- an alert's `alert_id`, or a body digest) until it expires (7 days for alerts, ours).
CREATE TABLE hook_deliveries (
  source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9-]{0,31}$'),
  key text NOT NULL CHECK (key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (source, key)
);
CREATE INDEX hook_deliveries_expires_at ON hook_deliveries (expires_at);
REVOKE ALL ON hook_deliveries FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON hook_deliveries TO asf_service;

-- One accepted alert delivery, insert-only. `run_id` is the `alert` run it started, written in the
-- run's insert transaction (C9: a run can cite only its own alert; SEC's evidence check matches
-- `delivery_id` and `run_id`).
CREATE TABLE alert_events (
  id bigserial PRIMARY KEY,
  source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9-]{0,31}$'),
  delivery_id text NOT NULL CHECK (delivery_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  app text NOT NULL CHECK (app ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
  received_at timestamptz NOT NULL DEFAULT now(),
  run_id uuid UNIQUE REFERENCES runs (id),
  UNIQUE (source, delivery_id)
);
REVOKE ALL ON alert_events FROM PUBLIC;
GRANT SELECT, INSERT ON alert_events TO asf_service;
GRANT USAGE ON SEQUENCE alert_events_id_seq TO asf_service;

-- ---- runs: v0.8's replay form becomes the run form (TRG-4) ----
-- `replay` as v0.8. `alert`: no work item, brief, branch or pull request (it publishes nothing).
-- Every other trigger as v0.8: a work item, a brief and a branch.
ALTER TABLE runs DROP CONSTRAINT runs_replay_form;
ALTER TABLE runs
  ADD CONSTRAINT runs_form CHECK (
    CASE
      WHEN trigger = 'replay'
        THEN replay_set_id IS NOT NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL AND head_sha IS NULL
      WHEN trigger = 'alert'
        THEN replay_set_id IS NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL
      ELSE replay_set_id IS NULL AND work_item_id IS NOT NULL AND brief_id IS NOT NULL AND branch IS NOT NULL
    END
  );
