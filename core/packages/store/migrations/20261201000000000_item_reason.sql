-- Up Migration
-- v0.1 close-out: the item keeps its own reason. A failed triage has no run, so until now its
-- reason lived only on the `item.transition` log row and `status` and `needs-you` could not show
-- it. The store writes the reason with every move into `failed` or `cancelled` and clears it on
-- any other move (a retry). Forward only, like the first migration.

ALTER TABLE work_items
  ADD COLUMN reason text CHECK (reason IN ('limit', 'preflight', 'checks', 'harness', 'forbidden-path',
    'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed'));

-- Items that ended before this migration: the reason of the move that ended them.
UPDATE work_items w
SET reason = l.reason
FROM (
  SELECT DISTINCT ON (work_item_id) work_item_id, reason, data ->> 'to' AS to_state
  FROM run_log
  WHERE event = 'item.transition' AND work_item_id IS NOT NULL
  ORDER BY work_item_id, id DESC
) l
WHERE l.work_item_id = w.id
  AND w.state IN ('failed', 'cancelled')
  AND l.to_state = w.state
  AND l.reason IN ('limit', 'preflight', 'checks', 'harness', 'forbidden-path', 'hidden-text', 'interrupted',
    'ci-check', 'sandbox', 'expired', 'killed', 'closed');

-- A reason only on an item that ended (as on runs). A failed item without one is refused by the
-- store, not here, so this migration cannot fail on an item that predates the column.
ALTER TABLE work_items ADD CONSTRAINT work_items_reason_ended CHECK (reason IS NULL OR state IN ('failed', 'cancelled'));
