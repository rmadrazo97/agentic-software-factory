-- Up Migration
-- AU-1 (docs/poc/plan-autonomy.md §3, §4; issue #20; proposed decision 86). Forward only. Who asked
-- for an item, recorded at intake: the input of a standing accept rule's `requesters`. A code, never
-- a login or text (inv-70). NULL on every item made before this migration and on items whose path
-- does not record it: a rule never accepts an item whose origin is unknown (fail closed). Set once.
ALTER TABLE work_items
  ADD COLUMN requester_kind text
    CHECK (requester_kind IN (
      'owner', 'owner-agent', 'raised', 'follow-up', 'level:ship', 'level:build', 'level:propose', 'other'
    ));

-- NULL -> a code once; never changed or cleared after.
CREATE FUNCTION work_items_requester_kind_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.requester_kind IS NOT NULL AND NEW.requester_kind IS DISTINCT FROM OLD.requester_kind THEN
    RAISE EXCEPTION 'work_items.requester_kind is set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_items_requester_kind_once BEFORE UPDATE ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_requester_kind_once();
REVOKE ALL ON FUNCTION work_items_requester_kind_once() FROM PUBLIC;
