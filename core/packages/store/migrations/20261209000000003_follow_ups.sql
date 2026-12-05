-- Up Migration
-- AU-2 (docs/poc/plan-autonomy.md §3, §4.5; proposed decision 87). Forward only. One row per owner
-- comment (on an item's issue or its pull request) or review (AU-3's hand-over) that became a
-- follow-up item: where it came from (source and the forge's ID), the parent item, and the item made
-- for it. Never the comment's text: that lives in the tracker, as the follow-up's request text. The
-- primary key makes one follow-up per comment, across polls and restarts. `work_item_id` is set
-- once; a claim without one may be given back (deleted) when the item could not be made. Empty
-- until an owner comments after a pull request exists (X-1).
CREATE TABLE item_follow_ups (
  source text NOT NULL CHECK (source IN ('issue', 'pr', 'review')),
  source_id bigint NOT NULL CHECK (source_id > 0),
  parent_work_item_id uuid NOT NULL REFERENCES work_items (id),
  work_item_id uuid NULL UNIQUE REFERENCES work_items (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, source_id),
  CHECK (work_item_id IS NULL OR work_item_id <> parent_work_item_id)
);
CREATE INDEX item_follow_ups_parent ON item_follow_ups (parent_work_item_id);

-- The item is set once and never changed or cleared; a row with an item is never deleted.
CREATE FUNCTION item_follow_ups_item_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.work_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'item_follow_ups: a made follow-up is kept';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.work_item_id IS NOT NULL AND NEW.work_item_id IS DISTINCT FROM OLD.work_item_id THEN
    RAISE EXCEPTION 'item_follow_ups: the follow-up item is set once';
  END IF;
  IF NEW.source <> OLD.source OR NEW.source_id <> OLD.source_id
     OR NEW.parent_work_item_id <> OLD.parent_work_item_id THEN
    RAISE EXCEPTION 'item_follow_ups: the source and parent are fixed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER item_follow_ups_item_once BEFORE UPDATE OR DELETE ON item_follow_ups
  FOR EACH ROW EXECUTE FUNCTION item_follow_ups_item_once();
REVOKE ALL ON FUNCTION item_follow_ups_item_once() FROM PUBLIC;
REVOKE ALL ON item_follow_ups FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON item_follow_ups TO asf_service;
