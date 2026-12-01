-- Up Migration
-- Agentic defence fix (core/.build/review/defence-security.md 2, defence-correctness.md 1 and 2;
-- inv-88). The `MAL-` guard reads an app's open malicious watch items by app from the database, never
-- from a window of log rows, and a `MAL-` record on an item that was already open (a forge alert's,
-- keyed by GHSA) counts. One row per flagged package version, shape-checked as
-- `runs.cooldown_version` is; insert-only; only for a private (`MAL-`) security item with a key.
-- Empty while the watch is off (inv-X-1). Forward only.

CREATE TABLE dep_denied (
  id bigserial PRIMARY KEY,
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  package text NOT NULL CHECK (package ~ '^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$'),
  version text NOT NULL CHECK (version ~ '^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$'),
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_item_id, package, version)
);
REVOKE ALL ON dep_denied FROM PUBLIC;
GRANT SELECT, INSERT ON dep_denied TO asf_service;
GRANT USAGE ON SEQUENCE dep_denied_id_seq TO asf_service;

-- The guard's read: an app's open private watch items (open: every state but merged and cancelled).
CREATE INDEX work_items_open_private_dep ON work_items (app)
  WHERE dep_key IS NOT NULL AND private AND state NOT IN ('merged', 'cancelled');

-- Items the watch opened as `MAL-` before this migration: their package version from the
-- `event.item_opened` row that opened them (the watch's fixed fields), where it passes the shape.
INSERT INTO dep_denied (work_item_id, package, version, at)
SELECT DISTINCT ON (w.id, l.data->>'package', l.data->>'version')
       w.id, l.data->>'package', l.data->>'version', l.at
  FROM work_items w
  JOIN run_log l
    ON l.event = 'event.item_opened' AND l.decision = 'ok'
   AND l.data->>'kind' = 'security-update' AND l.data->>'source' = 'osv'
   AND l.data->>'malicious' = 'true'
   AND l.data->>'app' = w.app AND l.data->>'dedupKey' = w.dep_key
 WHERE w.dep_key IS NOT NULL AND w.private
   AND (l.data->>'package') ~ '^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$'
   AND (l.data->>'version') ~ '^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$'
 ORDER BY w.id, l.data->>'package', l.data->>'version', l.at;
