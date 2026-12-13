-- Up Migration
-- What a step reported, for a later step of the same run: the masked report is one `report` text row
-- that the step points to. It expires with the other run text, and the step then stays with no report.
-- Forward only. No row is rewritten.
ALTER TABLE run_steps ADD COLUMN report_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;
