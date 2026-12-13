-- Up Migration
-- V1 plan, item 7: what an accepted undo took back outlives its text. Forward only; no row is
-- rewritten. After 30 days a brief's body was `{}`. `redactBriefs` now leaves the `undo` of an
-- accepted one (keys, commits and a date, no text), so `status` still says that a change was taken
-- back. Nothing else may stay in a redacted body.
ALTER TABLE briefs DROP CONSTRAINT briefs_redacted_body;
ALTER TABLE briefs ADD CONSTRAINT briefs_redacted_body
  CHECK (redacted_at IS NULL OR (body - 'undo' = '{}'::jsonb
    AND (NOT jsonb_exists(body, 'undo') OR jsonb_typeof(body->'undo') = 'object')));
