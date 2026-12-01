-- Up Migration
-- v0.8 "items out", part 2 (docs/poc/plan-v0.8.md §6, V8-14, inv-70; decision 56's end). Forward
-- only. Items live in the client's tracker: the service keeps no request text and no requester
-- login. `work_items.requester_login` and `request_text_id` are dropped with every `request` row of
-- `run_text`, and `request` is no longer a `run_text` kind. Briefs stay, and expire as before.
--
-- Runs after Ring 0's `factory-admin tracker export` (§6 "after the export"): an open item the export
-- would move and has not (no tracker ID; not an event item, a private raised item or an agent item
-- nobody accepted, which the export never moves) still has only its stored request text. This file
-- refuses to run while one exists, so no open item loses its words: export first, then migrate.
--
-- Onboarding read its repository back from the request text (`https://github.com/<owner>/<name>`).
-- It gets a structured column instead, `onboard_repo` (`<owner>/<name>`, an identifier like `app`,
-- never free text), filled here from that text for every onboarding item whose text is still held.

-- ---- the export came first ----
DO $$
DECLARE
  waiting bigint;
BEGIN
  SELECT count(*) INTO waiting FROM work_items w
    WHERE w.state IN ('created', 'triaged', 'queued', 'running', 'in_review')
      AND w.tracker_id IS NULL
      AND w.event_kind IS NULL
      AND w.request_text_id IS NOT NULL
      AND NOT w.private
      AND NOT (w.origin = 'agent' AND w.requester_id IS NULL);
  IF waiting > 0 THEN
    RAISE EXCEPTION 'items_out: % open item(s) are not in the tracker yet; run `factory-admin tracker export` first', waiting
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
END
$$;

-- ---- onboarding's repository: a structured column ----
ALTER TABLE work_items
  ADD COLUMN onboard_repo text
    CHECK (onboard_repo ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$' AND onboard_repo !~ '\.git$'),
  -- Only an onboarding item names a repository; it is set when the item is created, never after.
  ADD CONSTRAINT work_items_onboard_repo_route CHECK (onboard_repo IS NULL OR route = 'onboard');

UPDATE work_items w
   SET onboard_repo = substring(btrim(t.body) FROM '^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100})$')
  FROM run_text t
 WHERE w.route = 'onboard' AND t.id = w.request_text_id AND t.kind = 'request'
   AND btrim(t.body) ~ '^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'
   AND btrim(t.body) !~ '\.git$';

-- ---- the requester: its forge ID and opaque ID stay; the login goes ----
-- The one-way rule loses the login (a plpgsql body is only checked when it runs).
CREATE OR REPLACE FUNCTION work_items_one_way() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.origin IS DISTINCT FROM OLD.origin THEN
    RAISE EXCEPTION 'work_items.origin never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.private AND NOT NEW.private THEN
    RAISE EXCEPTION 'work_items.private never goes back to false' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.raised_by IS DISTINCT FROM OLD.raised_by
     OR NEW.raised_run_id IS DISTINCT FROM OLD.raised_run_id
     OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key
     OR NEW.regression_of IS DISTINCT FROM OLD.regression_of THEN
    RAISE EXCEPTION 'the raise columns never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.evidence IS NOT NULL AND NEW.evidence IS DISTINCT FROM OLD.evidence THEN
    RAISE EXCEPTION 'work_items.evidence is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.requester_id IS NOT NULL AND NEW.requester_id IS DISTINCT FROM OLD.requester_id THEN
    RAISE EXCEPTION 'the requester is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.onboard_repo IS DISTINCT FROM OLD.onboard_repo THEN
    RAISE EXCEPTION 'work_items.onboard_repo never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.occurrences < OLD.occurrences OR NEW.evidence_tries < OLD.evidence_tries THEN
    RAISE EXCEPTION 'occurrences and evidence tries only grow' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE work_items DROP CONSTRAINT IF EXISTS work_items_requester_pair;
ALTER TABLE work_items DROP COLUMN requester_login;

-- ---- the request text ----
ALTER TABLE work_items DROP COLUMN request_text_id;
DELETE FROM run_text WHERE kind = 'request';
ALTER TABLE run_text DROP CONSTRAINT run_text_kind_check;
ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
  CHECK (kind IN ('brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report', 'raised'));
