-- Up Migration
-- AU-2 (docs/poc/plan-autonomy.md §3, §4.6; proposed decision 87). Forward only. One row per status
-- comment the service posted (or is posting) on an item's issue: the item, the kind and a short ref
-- (a brief version, a pull request number, a wait kind): never the comment's text. The row is the
-- claim: a second sweep that finds it posts nothing (at most once). A post that fails deletes its
-- row, so the next sweep tries again. Empty until `DeployConfig.tracker.updates` is set (X-1).
-- Kind `answer` is the other way round: a requester's answer comment that re-triaged the item (ref
-- `c-<comment ID>`), claimed once so one comment re-triages at most once.
CREATE TABLE tracker_updates (
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  kind text NOT NULL CHECK (kind IN ('picked-up', 'accepted', 'pr-opened', 'needs-you', 'failed', 'answer')),
  ref text NOT NULL CHECK (ref ~ '^[a-z0-9][a-z0-9:-]{0,63}$'),
  posted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, kind, ref)
);
REVOKE ALL ON tracker_updates FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON tracker_updates TO asf_service;   -- no UPDATE
