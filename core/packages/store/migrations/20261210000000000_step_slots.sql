-- Up Migration
-- Decision 93 (docs/decisions/drafts/parallel-live-steps.md): several live steps at once in local
-- mode, one Lima VM per slot. Forward only. Every step row names the sandbox slot it ran in (1 to
-- 4; every row before this migration ran in the one slot there was, so it reads 1). The backstop
-- of the `sandbox-slot` advisory lock becomes one per slot: two `running` steps in one slot stay
-- impossible even if a lock's connection drops. With one slot (`run.maxLiveSteps` 1, the default)
-- every step takes slot 1, so this is exactly the old `run_steps_one_running`.
ALTER TABLE run_steps ADD COLUMN slot smallint NOT NULL DEFAULT 1 CONSTRAINT run_steps_slot_range CHECK (slot BETWEEN 1 AND 4);
DROP INDEX run_steps_one_running;
CREATE UNIQUE INDEX run_steps_one_running_per_slot ON run_steps (slot) WHERE state = 'running';
