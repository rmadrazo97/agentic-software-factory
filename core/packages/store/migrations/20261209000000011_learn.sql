-- Up Migration
-- AU-17 (docs/poc/plan-autonomy.md §3 "It learns"). Forward only. Empty until the applied policy
-- says `learn: true` (X-1).
--
-- `lessons`: one row per source event (an owner's change-request review, a factory pull request
-- closed unmerged, a group of review-agent findings on one head, an owner comment made a follow-up).
-- Fixed fields only: codes, a coarse area token, numbers, an item key and dates. No text column
-- exists, so no comment, review, finding or file text can be kept (plan §4.5). Each row expires
-- (`expires_at`, set by the service); the retention sweep deletes it, with a 12-month backstop by
-- the database clock like the run log.
CREATE TABLE lessons (
  id bigserial PRIMARY KEY,
  app text NOT NULL CHECK (app ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$'),
  source text NOT NULL CHECK (source IN ('change-request', 'declined', 'review-finding', 'follow-up')),
  category text NOT NULL CHECK (category IN (
    'correctness', 'tests', 'security', 'performance', 'style', 'docs', 'dependencies',
    'check-weakening', 'scope', 'other', 'change-request', 'declined-pr', 'follow-up')),
  area text NOT NULL CHECK (area ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  severity text NULL CHECK (severity IN ('high', 'medium', 'low', 'info')),
  route text NULL CHECK (route IN ('direct', 'brief', 'spec', 'program', 'onboard')),
  item_key text NULL CHECK (item_key ~ '^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$'),
  count integer NOT NULL CHECK (count BETWEEN 1 AND 1000),
  dedupe text NOT NULL CHECK (dedupe ~ '^[a-z0-9][a-z0-9:._-]{0,159}$'),
  at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > at),
  UNIQUE (app, dedupe)
);
CREATE INDEX lessons_app_expires ON lessons (app, expires_at);
CREATE INDEX lessons_expires ON lessons (expires_at);

-- A lesson is never changed: recorded once, then deleted when it expires.
CREATE FUNCTION lessons_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'lessons: a lesson is never changed';
END $$;
CREATE TRIGGER lessons_fixed BEFORE UPDATE ON lessons FOR EACH ROW EXECUTE FUNCTION lessons_fixed();
REVOKE ALL ON FUNCTION lessons_fixed() FROM PUBLIC;
REVOKE ALL ON lessons FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON lessons TO asf_service;
GRANT USAGE ON SEQUENCE lessons_id_seq TO asf_service;

-- `lesson_proposals`: each `context/lessons.md` pull request the curator opened, keyed by its content
-- (`les-<16 hex>`). A proposal a person closed is `declined` for good: the same content is never
-- proposed again. `declined` and `merged` are final; a row is never deleted.
CREATE TABLE lesson_proposals (
  app text NOT NULL CHECK (app ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$'),
  id text NOT NULL CHECK (id ~ '^les-[0-9a-f]{16}$'),
  pr_number integer NOT NULL CHECK (pr_number > 0),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'declined', 'merged')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app, id)
);

CREATE FUNCTION lesson_proposals_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'open' AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'lesson_proposals: a closed proposal is final';
  END IF;
  IF NEW.app <> OLD.app OR NEW.id <> OLD.id OR NEW.pr_number <> OLD.pr_number
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'lesson_proposals: only the state changes';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lesson_proposals_final BEFORE UPDATE ON lesson_proposals
  FOR EACH ROW EXECUTE FUNCTION lesson_proposals_final();
REVOKE ALL ON FUNCTION lesson_proposals_final() FROM PUBLIC;
REVOKE ALL ON lesson_proposals FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (state, updated_at) ON lesson_proposals TO asf_service;   -- no DELETE
