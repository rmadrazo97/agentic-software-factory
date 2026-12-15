-- Up Migration
-- plan-ofs WP6b (§7.1a, §7.2, §11.2): the applied tree's format, and the code half of the service
-- config an OFS apply validated. Both are NULL on every existing row, and NULL reads as legacy, so a
-- legacy install runs exactly as before: start reads service.yaml, apply takes the legacy path.
-- Only an apply of an OFS tree writes them (`setAppliedOfs`), together with the applied commit.
-- Additive and forward only. No row is rewritten. asf_service already holds SELECT and UPDATE on
-- factory_state, which covers the new columns.
ALTER TABLE factory_state ADD COLUMN format text CHECK (format IN ('legacy', 'ofs'));
ALTER TABLE factory_state ADD COLUMN applied_settings jsonb CHECK (
  applied_settings IS NULL OR jsonb_typeof(applied_settings) = 'object'
);
