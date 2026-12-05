-- Up Migration
-- AU-20 (docs/poc/plan-autonomy.md §3, "Interactive feature explainer"). Forward only.
-- `item_visuals` also keeps the item's explainer: kind `explain`, a JSON record the service builds
-- around the agent's checked `explain.json` (and, after a `verify` step, the code it read from the
-- forge at the pull request's head). It is stored by `triage` or `spec` (the planned design) or by a
-- run's `verify` step (the built design), up to 160 KiB. Empty unless `visual:explain` is attached
-- (inv-X-1).
ALTER TABLE item_visuals DROP CONSTRAINT item_visuals_kind_check;
ALTER TABLE item_visuals ADD CONSTRAINT item_visuals_kind_check
  CHECK (kind IN ('mermaid', 'html', 'explain'));
ALTER TABLE item_visuals DROP CONSTRAINT item_visuals_step_kind_check;
ALTER TABLE item_visuals ADD CONSTRAINT item_visuals_step_kind_check
  CHECK (step_kind IN ('triage', 'spec', 'verify'));
ALTER TABLE item_visuals DROP CONSTRAINT item_visuals_bytes_check;
ALTER TABLE item_visuals ADD CONSTRAINT item_visuals_bytes_check
  CHECK (bytes BETWEEN 1 AND 163840);
-- A verify step stores an explainer only (its visuals are AU-19's triage and spec ones).
ALTER TABLE item_visuals ADD CONSTRAINT item_visuals_verify_explain
  CHECK (step_kind <> 'verify' OR kind = 'explain');
