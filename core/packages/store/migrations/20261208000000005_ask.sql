-- Up Migration
-- v1.x ASK (docs/poc/plan-v1.x.md §4 "ASK"; docs/context/README.md "Asking" 6; V1x contracts design
-- D3, §6). Forward only. Moved from `@asf/ask`'s proposed migration. Empty until `DeployConfig.ask`
-- is present (inv-X-1).
--
-- One row per admitted ask: the asker's opaque ID (never a login or forge ID), when, the masked
-- question (the caller masks; the store never sees the raw text), and the checked paths cited.
-- Rows expire whole at 30 days (the service's daily tick deletes them). Deleting the person's
-- `person_ids` row forgets their asks too.
--
-- D3: an ask runs under a `runs` row (trigger `ask`), so v0.5's one-raise-per-run backstop,
-- metering and `kill` apply unchanged, and a raise from an ask has the run `work_items` requires
-- (`raised_run_id`). `run_id` is unique and NOT NULL: the run is recorded before the row (tightened
-- in place by the v1.x wave 2 contracts; the file was unreleased).
CREATE TABLE ask_log (
  id bigserial PRIMARY KEY,
  person uuid NOT NULL REFERENCES person_ids (opaque_id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  masked_question text NOT NULL CHECK (char_length(masked_question) BETWEEN 1 AND 4000),
  paths text[] NOT NULL DEFAULT '{}' CHECK (cardinality(paths) <= 10),
  run_id uuid NOT NULL UNIQUE REFERENCES runs (id)
);
CREATE INDEX ask_log_person_at ON ask_log (person, at);
CREATE INDEX ask_log_at ON ask_log (at);

-- The question, the time and the run never change; the cited paths are set once, from empty.
CREATE FUNCTION ask_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.person <> OLD.person OR NEW.at <> OLD.at OR NEW.masked_question <> OLD.masked_question
     OR NEW.run_id IS DISTINCT FROM OLD.run_id THEN
    RAISE EXCEPTION 'ask_log: person, at, masked_question and run_id are fixed';
  END IF;
  IF OLD.paths <> '{}' AND NEW.paths <> OLD.paths THEN
    RAISE EXCEPTION 'ask_log: paths are set once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ask_log_guard BEFORE UPDATE ON ask_log FOR EACH ROW EXECUTE FUNCTION ask_log_guard();
REVOKE ALL ON FUNCTION ask_log_guard() FROM PUBLIC;

REVOKE ALL ON ask_log FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (paths), DELETE ON ask_log TO asf_service;
GRANT USAGE ON SEQUENCE ask_log_id_seq TO asf_service;

-- ---- run_steps: an `ask` run's one `ask` step (no item; `startStep` pairs it with trigger `ask` only) ----
-- (v1.x wave 1 wiring: added in place, the file is unreleased.)
ALTER TABLE run_steps DROP CONSTRAINT run_steps_kind_check;
ALTER TABLE run_steps ADD CONSTRAINT run_steps_kind_check
  CHECK (kind IN ('triage', 'build', 'fix', 'verify', 'spec', 'onboard', 'scan', 'ask'));

-- ---- runs: the `ask` trigger and its form (no work item, brief, branch or pull request) ----
ALTER TABLE runs DROP CONSTRAINT runs_trigger_check;
ALTER TABLE runs ADD CONSTRAINT runs_trigger_check CHECK (trigger IN ('backlog', 'schedule', 'request', 'alert',
  'ci-failure', 'dependency-update', 'security-update', 'session', 'retry', 'replay', 'ask'));
ALTER TABLE runs DROP CONSTRAINT runs_form;
ALTER TABLE runs
  ADD CONSTRAINT runs_form CHECK (
    CASE
      WHEN trigger = 'replay'
        THEN replay_set_id IS NOT NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL AND head_sha IS NULL
      WHEN trigger IN ('alert', 'ask')
        THEN replay_set_id IS NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
             AND pr_number IS NULL
      WHEN trigger = 'schedule'
        THEN replay_set_id IS NULL AND work_item_id IS NULL AND brief_id IS NULL
      ELSE replay_set_id IS NULL AND work_item_id IS NOT NULL AND brief_id IS NOT NULL AND branch IS NOT NULL
    END
  );
