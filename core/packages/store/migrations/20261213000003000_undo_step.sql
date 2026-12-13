-- Up Migration
-- V1 plan, item 7 (U2): a run may have an `undo` step, which git does inside the service
-- (`RUN_STEP_KINDS`). Forward only. No row is rewritten; no code starts one yet.
--
-- The kind check keeps every value it had and gains `undo`. Such a step always has its run:
-- `run_steps_runless` refuses one without. While it runs it counts as the step of its slot, as every
-- kind does: `run_steps_one_running_per_slot` is not touched.
ALTER TABLE run_steps DROP CONSTRAINT run_steps_kind_check;
ALTER TABLE run_steps ADD CONSTRAINT run_steps_kind_check
  CHECK (kind IN ('triage', 'build', 'fix', 'verify', 'spec', 'onboard', 'scan', 'ask', 'undo'));
