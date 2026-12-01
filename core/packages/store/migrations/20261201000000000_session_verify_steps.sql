-- Up Migration
-- v0.2 (plan-v0.2 §6): a session review is a `verify` step with no run. Its `commit_sha` holds the
-- session pull request head it reviews. No table, column or grant changes. Forward only.
--
-- The v0.1 check "(kind = 'triage') = (run_id IS NULL)" was written without a name in the initial
-- migration, so PostgreSQL named it. Find it by its definition, refuse unless exactly one
-- constraint matches, and drop it. The match is on the deparsed definition, so it does not depend
-- on the generated name (normally run_steps_check).
DO $$
DECLARE
  matched text[];
BEGIN
  SELECT array_agg(c.conname ORDER BY c.conname) INTO matched
  FROM pg_constraint c
  WHERE c.conrelid = 'run_steps'::regclass
    AND c.contype = 'c'
    AND regexp_replace(pg_get_constraintdef(c.oid), '\s+', ' ', 'g')
      = 'CHECK (((kind = ''triage''::text) = (run_id IS NULL)))';
  IF coalesce(array_length(matched, 1), 0) <> 1 THEN
    RAISE EXCEPTION 'session_verify_steps: expected exactly one run_steps triage/run check, found %',
      coalesce(array_length(matched, 1), 0);
  END IF;
  EXECUTE format('ALTER TABLE run_steps DROP CONSTRAINT %I', matched[1]);
END
$$;

-- Every step has a run, except triage (decision 23) and a session review's verify step, which
-- must name the head it reviews. A triage step never has a run.
ALTER TABLE run_steps
  ADD CONSTRAINT run_steps_runless
    CHECK (run_id IS NOT NULL OR kind = 'triage' OR (kind = 'verify' AND commit_sha IS NOT NULL)),
  ADD CONSTRAINT run_steps_triage_runless CHECK (kind <> 'triage' OR run_id IS NULL);

-- Attempts per (item, head) and the daily cap read run-less verify steps.
CREATE INDEX run_steps_session_verify ON run_steps (work_item_id, commit_sha) WHERE run_id IS NULL AND kind = 'verify';
