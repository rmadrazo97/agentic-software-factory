-- Up Migration
-- GH-143 (spec GH-121/3): a build or fix step that reports a blocker parks its run `waiting (blocked)`,
-- with the masked reason in one `blocker` text row that the run points to. Both checks widen by one
-- value and keep every existing one. Forward only. No row is rewritten.
ALTER TABLE runs DROP CONSTRAINT runs_wait_kind_check;
ALTER TABLE runs ADD CONSTRAINT runs_wait_kind_check CHECK (wait_kind IN ('ci', 'review', 'answer', 'accept', 'level', 'blocked'));
-- The text kind check keeps every value it allows now. After `20261207000000002_request_text_out` that
-- is the api's list; a database that has not run that removal still allows (and may hold) `request`
-- rows, and keeps `request` here too. A check without its generated name fails loudly.
DO $$
DECLARE
  keeps_request boolean;
BEGIN
  SELECT pg_get_constraintdef(oid) LIKE '%''request''%' INTO keeps_request
    FROM pg_constraint WHERE conrelid = 'run_text'::regclass AND conname = 'run_text_kind_check';
  IF keeps_request IS NULL THEN
    RAISE EXCEPTION 'blocked: run_text_kind_check not found' USING ERRCODE = 'undefined_object';
  END IF;
  ALTER TABLE run_text DROP CONSTRAINT run_text_kind_check;
  IF keeps_request THEN
    ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
      CHECK (kind IN ('request', 'brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report', 'raised', 'blocker'));
  ELSE
    ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
      CHECK (kind IN ('brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report', 'raised', 'blocker'));
  END IF;
END
$$;
ALTER TABLE runs ADD COLUMN blocker_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;
