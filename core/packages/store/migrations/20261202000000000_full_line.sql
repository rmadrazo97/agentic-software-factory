-- Up Migration
-- v0.3 "full line" (docs/poc/plan-v0.3.md §6). Forward only. Five columns, four widened checks,
-- and (V3-0) the run log's actor check widened for the MCP door. No table, index or grant.
-- Wave B (v0.3 unreleased, so changed in place): a sixth column, runs.specs_text_id (V3-14).
-- Fix round (still unreleased): runs.onboard_report_text_id and run_steps.seen_at.
--
-- The widened checks were column checks without a name in the initial migration, so PostgreSQL
-- named them <table>_<column>_check. Each is dropped by that name, with no IF EXISTS (a database
-- where the name differs fails here and changes nothing: the migration runs in one transaction),
-- and the wider one is added under the same name. v0.2's run_steps_runless checks stay as they are.

-- Parked runs (§3.1): wait on the requester's answers, or on a CLI accept of changed criteria.
ALTER TABLE runs DROP CONSTRAINT runs_wait_kind_check;
ALTER TABLE runs ADD CONSTRAINT runs_wait_kind_check CHECK (wait_kind IN ('ci', 'review', 'answer', 'accept'));

-- Crash requeue (§3.3): at most three, counted on the run. Existing runs start at 0.
ALTER TABLE runs ADD COLUMN attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3);

-- The parked questions and the answers: one masked text row each, gone when the text expires.
ALTER TABLE runs
  ADD COLUMN question_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL,
  ADD COLUMN answer_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;

-- Onboarding (§3.4): the control-repo pull request of an onboarding run.
ALTER TABLE runs ADD COLUMN control_pr_number int CHECK (control_pr_number > 0);

-- Program (§3.2; request V3-14): the run's validated, masked specs, one text row. Children are made
-- from it on the merge, days and restarts after the spec step; gone with the text, nothing spawns.
ALTER TABLE runs ADD COLUMN specs_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;

-- Fix round (lifecycle review M3): an onboarding run's masked report, one text row, so a run
-- redone after a crash renders the same control-repo pull request.
ALTER TABLE runs ADD COLUMN onboard_report_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;

-- Fix round (lifecycle review M1): the executor's heartbeat for a running step. A step lost to a
-- crash is charged its time up to its last beat, never the downtime after it.
ALTER TABLE run_steps ADD COLUMN seen_at timestamptz;

-- The two new step kinds (§5 steps.ts).
ALTER TABLE run_steps DROP CONSTRAINT run_steps_kind_check;
ALTER TABLE run_steps ADD CONSTRAINT run_steps_kind_check
  CHECK (kind IN ('triage', 'build', 'fix', 'verify', 'spec', 'onboard'));

-- The service's own route (§3.4), and Program children (§3.2).
ALTER TABLE work_items DROP CONSTRAINT work_items_route_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_route_check
  CHECK (route IN ('direct', 'brief', 'spec', 'program', 'onboard'));
ALTER TABLE work_items ADD COLUMN parent_id uuid REFERENCES work_items (id);

-- Text kinds for the questions, the answers and the onboarding report.
ALTER TABLE run_text DROP CONSTRAINT run_text_kind_check;
ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
  CHECK (kind IN ('request', 'brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report'));

-- V3-0, beyond §6's four: the MCP door acts for the owner (api Actor `owner:<id>@mcp`, §3.6).
-- Without this an action through the MCP door could not write its log row.
ALTER TABLE run_log DROP CONSTRAINT run_log_actor_check;
ALTER TABLE run_log ADD CONSTRAINT run_log_actor_check
  CHECK (actor ~ '^(service|owner:[1-9][0-9]{0,18}@(cli|slack|mcp)|forge:[1-9][0-9]{0,18})$');
