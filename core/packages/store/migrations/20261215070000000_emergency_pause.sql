-- Up Migration
-- plan-ofs WP7a (§7.4, §7.1 row 48): the pull requests that carry an emergency stop into code, and
-- the resumes that take it out again, per scope (the factory, or one app). NULL on every existing
-- row; only an install whose applied tree is OFS ever writes it, so a legacy install runs exactly as
-- before. The emergency flag itself stays `paused` (and the app-block rows of the run log), as
-- today: this migration does not touch it.
-- Additive and forward only. No row is rewritten. asf_service already holds SELECT and UPDATE on
-- factory_state, which covers the new column.
ALTER TABLE factory_state ADD COLUMN pause_pr jsonb CHECK (pause_pr IS NULL OR jsonb_typeof(pause_pr) = 'object');
