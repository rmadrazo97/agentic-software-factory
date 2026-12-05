-- Up Migration
-- AU-19 (docs/poc/plan-autonomy.md §3, "Visual by default, through portable skills"). Forward only.
-- The visuals a `triage` or `spec` step returned while the `visual` add-on pack was attached: one
-- row per item and name (a later step replaces a name). The body is masked text in `run_text`
-- (kind `report`), so it expires with the other run text and the row goes with it (ON DELETE
-- CASCADE from `deleteExpiredTexts`, inv-34's 30-day backstop included). Empty unless the pack is
-- pinned (inv-X-1).
CREATE TABLE item_visuals (
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  kind text NOT NULL CHECK (kind IN ('mermaid', 'html')),
  step_kind text NOT NULL CHECK (step_kind IN ('triage', 'spec')),
  step_id uuid NULL REFERENCES run_steps (id),
  text_id uuid NOT NULL REFERENCES run_text (id) ON DELETE CASCADE,
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 61440),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, name)
);
CREATE INDEX item_visuals_text ON item_visuals (text_id);

REVOKE ALL ON item_visuals FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON item_visuals TO asf_service;
