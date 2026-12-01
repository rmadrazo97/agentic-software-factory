-- Up Migration
-- v0.8 "items out" (docs/poc/plan-v0.8.md §6, V8-14; decision 56's end). Forward only. Runs after
-- Ring 0's `factory-admin tracker export`: items live in the client's tracker, so the service keeps no
-- request text and no requester login (inv-70).

-- ---- 1. An event item's brief is the service's own (plan 3.6, decision 50; request V8-4 §1) ----
-- Nobody accepts it: `accepted_by` may be NULL on an accepted brief, for an event item only. A CHECK
-- cannot read the item, so a trigger holds the rule; every other accepted brief still names its person.
ALTER TABLE briefs DROP CONSTRAINT IF EXISTS briefs_check;
ALTER TABLE briefs ADD CONSTRAINT briefs_accepted_at CHECK (status <> 'accepted' OR accepted_at IS NOT NULL);

CREATE FUNCTION briefs_event_acceptor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'accepted' AND NEW.accepted_by IS NULL
     AND NOT EXISTS (SELECT 1 FROM work_items w WHERE w.id = NEW.work_item_id AND w.event_kind IS NOT NULL) THEN
    RAISE EXCEPTION 'briefs: only an event item''s brief is accepted by no person' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION briefs_event_acceptor() FROM PUBLIC;
CREATE TRIGGER briefs_event_acceptor BEFORE INSERT OR UPDATE ON briefs
  FOR EACH ROW EXECUTE FUNCTION briefs_event_acceptor();
