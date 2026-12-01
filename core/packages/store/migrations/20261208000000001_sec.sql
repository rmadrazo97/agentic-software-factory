-- Up Migration
-- v1.x SEC (docs/poc/plan-v1.x.md §4 "SEC"; V1x contracts design §4, §6). Forward only. The item
-- keys an `alert.raise` page was sent for (`PagedKeys.claim`): one page per key, ever. A table, not
-- a `work_items` column, so no v0.x table changes. Insert-only; empty while no script-monitor lane
-- exists (inv-X-1).
CREATE TABLE alert_pages (
  item_key text PRIMARY KEY CHECK (item_key ~ '^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$'),
  paged_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON alert_pages FROM PUBLIC;
GRANT SELECT, INSERT ON alert_pages TO asf_service;
