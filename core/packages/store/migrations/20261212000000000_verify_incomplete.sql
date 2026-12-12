-- Up Migration
-- GH-104 (specs/GH-104/1-verify-incomplete-parks.md). Forward only. Two nullable run columns:
-- `verify_incomplete`, why the run's verify stopped without a review brief (its turn limit or its
-- time limit), set while the run is parked in its review wait with tier `full-review`; and
-- `budget_from_ms`, the run's `wall_ms` at which an owner action restarted its time budget. Every
-- existing row reads null for both, so every run's budget is exactly as before.
ALTER TABLE runs ADD COLUMN verify_incomplete text
  CONSTRAINT runs_verify_incomplete_cause CHECK (verify_incomplete IN ('max-turns', 'time-limit'));
ALTER TABLE runs ADD COLUMN budget_from_ms bigint
  CONSTRAINT runs_budget_from_ms_range CHECK (budget_from_ms >= 0);
