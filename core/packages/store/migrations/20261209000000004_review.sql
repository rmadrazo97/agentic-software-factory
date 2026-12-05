-- Up Migration
-- Autonomy AU-3 (docs/poc/plan-autonomy.md §3): the fail and cancel reasons gain `review`, on runs
-- and on items alike: a change request after the review fix budget was used ends the run with
-- `review` (failed, or cancelled when it was handed over to a follow-up item), never `checks`.
-- Forward only. No row is written: until `policy.spec.fixSteps` or `followUpOnExhausted` is set,
-- no run ends with it.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('limit', 'preflight', 'checks', 'harness',
  'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed', 'review'));
ALTER TABLE work_items DROP CONSTRAINT work_items_reason_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_reason_check CHECK (reason IN ('limit', 'preflight', 'checks',
  'harness', 'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed', 'review'));
