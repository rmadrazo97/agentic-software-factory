-- Up Migration
-- GH-143 (spec GH-121/3): a build or fix step that reports a blocker parks its run `waiting (blocked)`,
-- with the masked reason in one `blocker` text row that the run points to. Both checks widen by one
-- value and keep every existing one. Forward only. No row is rewritten.
ALTER TABLE runs DROP CONSTRAINT runs_wait_kind_check;
ALTER TABLE runs ADD CONSTRAINT runs_wait_kind_check CHECK (wait_kind IN ('ci', 'review', 'answer', 'accept', 'level', 'blocked'));
ALTER TABLE run_text DROP CONSTRAINT run_text_kind_check;
ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
  CHECK (kind IN ('brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report', 'raised', 'blocker'));
ALTER TABLE runs ADD COLUMN blocker_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;
