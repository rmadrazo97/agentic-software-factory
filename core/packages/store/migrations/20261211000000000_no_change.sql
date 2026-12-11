-- Up Migration
-- GH-105: the fail reasons gain `no-change` and `blocked-prerequisite`, on runs and on items alike:
-- a build step that ended well but changed no files fails with one of them, never `harness`. The
-- step's reason is on the run's `run.no_change` log row. Forward only. No row is written.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('limit', 'preflight', 'checks', 'harness',
  'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed', 'review', 'no-change', 'blocked-prerequisite'));
ALTER TABLE work_items DROP CONSTRAINT work_items_reason_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_reason_check CHECK (reason IN ('limit', 'preflight', 'checks',
  'harness', 'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed', 'review', 'no-change', 'blocked-prerequisite'));
