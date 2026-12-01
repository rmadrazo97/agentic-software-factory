-- Up Migration
-- v0.8 "launch" (docs/poc/plan-v0.8.md §6). Forward only. Items live in the client's tracker
-- (decision 56's end): `work_items` stays the one item table and gains the tracker's ID, the gate
-- and the event kind; the requester becomes an opaque ID. Replay sets and their results, the poll's
-- cursor, and the install's operations facts. Nothing here reads or writes text.
-- Beyond §6 (V8-0): value checks on every new column, the new columns one-way (trigger
-- `work_items_launch_one_way`), replay sets fixed and results insert-only, the auto-merge blockers and the run
-- log's actor form widened for v0.8's codes. The key default stays `ASF-<seq>` until every item
-- comes from the tracker; V8-14's second migration (`…01_items_out.sql`) drops it with the text
-- columns, `requester_id`, `requester_login` and the forge-ID actor forms.
-- Numbering: v0.7's migration is 20261206…; this one follows it (plan-v0.8 "Numbering" stands).
-- V8-1 (end of file): Ring 0's tracker key (the export's mapping) and the one-time opaque-ID rewrite
-- of the run log.

-- ---- work_items (3.2, 3.5, 3.6) ----

ALTER TABLE work_items
  -- The tracker's own stable ID (GitHub: the issue's numeric id, as text). Set once.
  ADD COLUMN tracker_id text UNIQUE CHECK (tracker_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- A polled item no level-holder created (inv-71): triage only; never goes back to false.
  ADD COLUMN gated boolean NOT NULL DEFAULT false,
  -- The event kind of an `sre` item (decision 50); null for every other item. Never changes.
  ADD COLUMN event_kind text CHECK (event_kind IN ('ci-failure', 'dependency-update', 'security-update')),
  -- The requester as an opaque ID (3.5). Forgetting the person (`forgetPerson`) deletes the
  -- person_ids row, which sets this to NULL; nothing else changes it once set.
  ADD COLUMN requester uuid REFERENCES person_ids (opaque_id) ON DELETE SET NULL;

-- Keys are `<prefix>-<n>` (3.2); `ASF-n` still parses. Never `#n`.
ALTER TABLE work_items DROP CONSTRAINT work_items_key_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_key_check CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$');

-- An event item is the service's, from fixed fields: no person requested it and it is not gated.
ALTER TABLE work_items
  ADD CONSTRAINT work_items_event_plain CHECK (event_kind IS NULL OR (requester IS NULL AND NOT gated));
-- A tracker item (a door's `create`, the poll, an event) needs no forge ID or login: its requester
-- is the opaque `requester` (or none: a bot, an event). v0.5's rule stays for the other items.
-- (Ring 0's exported items keep their `requester_id` until V8-14 drops the column.)
ALTER TABLE work_items DROP CONSTRAINT work_items_requester;
ALTER TABLE work_items
  ADD CONSTRAINT work_items_requester CHECK (origin = 'agent' OR requester_id IS NOT NULL OR tracker_id IS NOT NULL);

-- Every requester so far gets their opaque ID (one link row per forge ID).
INSERT INTO person_ids (forge_id)
  SELECT DISTINCT requester_id FROM work_items WHERE requester_id IS NOT NULL
  ON CONFLICT (forge_id) DO NOTHING;
UPDATE work_items w SET requester = p.opaque_id
  FROM person_ids p
  WHERE w.requester_id IS NOT NULL AND p.forge_id = w.requester_id AND w.requester IS NULL;

CREATE FUNCTION work_items_launch_one_way() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.gated AND NOT NEW.gated THEN
    RAISE EXCEPTION 'work_items.gated never goes back to false' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.tracker_id IS NOT NULL AND NEW.tracker_id IS DISTINCT FROM OLD.tracker_id THEN
    RAISE EXCEPTION 'work_items.tracker_id is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.event_kind IS DISTINCT FROM OLD.event_kind THEN
    RAISE EXCEPTION 'work_items.event_kind never changes' USING ERRCODE = 'check_violation';
  END IF;
  -- NULL -> id (set once) and id -> NULL (the person was forgotten) only.
  IF OLD.requester IS NOT NULL AND NEW.requester IS NOT NULL AND NEW.requester <> OLD.requester THEN
    RAISE EXCEPTION 'work_items.requester is set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_items_launch_one_way BEFORE UPDATE ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_launch_one_way();
REVOKE ALL ON FUNCTION work_items_launch_one_way() FROM PUBLIC;

CREATE INDEX work_items_requester ON work_items (requester) WHERE requester IS NOT NULL;

-- ---- the tracker poll's cursor (3.2): one row ----

CREATE TABLE tracker_cursor (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  cursor text NOT NULL CHECK (length(cursor) BETWEEN 1 AND 512 AND cursor ~ '^[ -~]+$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON tracker_cursor FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON tracker_cursor TO asf_service;

-- ---- replay (3.6, inv-80; request ahead-v08-replay 4): fixed sets (ended once) and results ----

CREATE TABLE replay_sets (
  -- SHA-256 of the canonical set (`release`'s `replaySetId`).
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
  runner text NOT NULL CHECK (runner ~ '^[a-z][a-z0-9-]{0,31}$'),
  incumbent text NOT NULL CHECK (incumbent ~ '^[a-z][a-z0-9-]{0,31}$'),
  fixed_at timestamptz NOT NULL,
  -- The whole plan (request ahead-v08-replay 4): runs are re-derived and re-hashed on every read.
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object' AND plan ->> 'setId' = id),
  service_excluded jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(service_excluded) = 'array'),
  ended_at timestamptz,
  ended text CHECK (ended IN ('scored', 'inputs-expired', 'set-changed', 'killed')),
  CHECK ((ended IS NULL) = (ended_at IS NULL))
);
REVOKE ALL ON replay_sets FROM PUBLIC;
-- UPDATE only to end a set (the trigger below keeps everything else fixed).
GRANT SELECT, INSERT, UPDATE ON replay_sets TO asf_service;

CREATE FUNCTION replay_sets_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.runner IS DISTINCT FROM OLD.runner
     OR NEW.incumbent IS DISTINCT FROM OLD.incumbent OR NEW.fixed_at IS DISTINCT FROM OLD.fixed_at
     OR NEW.plan IS DISTINCT FROM OLD.plan OR NEW.service_excluded IS DISTINCT FROM OLD.service_excluded THEN
    RAISE EXCEPTION 'a replay set is fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.ended IS NOT NULL AND (NEW.ended IS DISTINCT FROM OLD.ended OR NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION 'a replay set ends once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER replay_sets_fixed BEFORE UPDATE ON replay_sets
  FOR EACH ROW EXECUTE FUNCTION replay_sets_fixed();
REVOKE ALL ON FUNCTION replay_sets_fixed() FROM PUBLIC;

-- Results reference their `runs` row, so they are created after the runs columns below.


-- ---- runs: the replay form (no work item, no brief, no branch) ----

ALTER TABLE runs DROP CONSTRAINT runs_trigger_check;
ALTER TABLE runs ADD CONSTRAINT runs_trigger_check CHECK (trigger IN ('backlog', 'schedule', 'request', 'alert',
  'ci-failure', 'dependency-update', 'security-update', 'session', 'retry', 'replay'));
ALTER TABLE runs ADD COLUMN replay_set_id text REFERENCES replay_sets (id);
ALTER TABLE runs ALTER COLUMN work_item_id DROP NOT NULL;
ALTER TABLE runs ALTER COLUMN brief_id DROP NOT NULL;
ALTER TABLE runs ALTER COLUMN branch DROP NOT NULL;
ALTER TABLE runs
  ADD CONSTRAINT runs_replay_form CHECK (
    CASE WHEN trigger = 'replay'
      THEN replay_set_id IS NOT NULL AND work_item_id IS NULL AND brief_id IS NULL AND branch IS NULL
           AND pr_number IS NULL AND head_sha IS NULL
      ELSE replay_set_id IS NULL AND work_item_id IS NOT NULL AND brief_id IS NOT NULL AND branch IS NOT NULL
    END
  );

-- A run waits on `level` when its accountable person no longer holds Build at a step start
-- (identity 8; request ahead-v08-people 1).
ALTER TABLE runs DROP CONSTRAINT runs_wait_kind_check;
ALTER TABLE runs ADD CONSTRAINT runs_wait_kind_check CHECK (wait_kind IN ('ci', 'review', 'answer', 'accept', 'level'));

ALTER TABLE runs ADD COLUMN replay_plan_run_id text CHECK (replay_plan_run_id ~ '^[0-9a-f]{16}:[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}:[a-z][a-z0-9-]{0,31}:[123]$');
ALTER TABLE runs ADD CONSTRAINT runs_replay_plan_run CHECK ((trigger = 'replay') = (replay_plan_run_id IS NOT NULL));
CREATE UNIQUE INDEX runs_replay_plan_run_once ON runs (replay_set_id, replay_plan_run_id) WHERE trigger = 'replay';

-- One graded run (agents 4: only the service's grader writes these), insert-only.
CREATE TABLE replay_results (
  set_id text NOT NULL REFERENCES replay_sets (id),
  plan_run_id text NOT NULL,
  run_id uuid NOT NULL REFERENCES runs (id),
  item text NOT NULL CHECK (item ~ '^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$'),
  runner text NOT NULL CHECK (runner ~ '^[a-z][a-z0-9-]{0,31}$'),
  n smallint NOT NULL CHECK (n BETWEEN 1 AND 3),
  -- `infra`: a sandbox or install failure, shown apart and never counted as a fail.
  outcome text NOT NULL CHECK (outcome IN ('passed', 'failed', 'infra')),
  usd numeric(12, 6) NOT NULL CHECK (usd >= 0),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (set_id, plan_run_id)
);
REVOKE ALL ON replay_results FROM PUBLIC;
GRANT SELECT, INSERT ON replay_results TO asf_service;

-- A replay step has no work item; every other step keeps its item (triage and session verify too).
ALTER TABLE run_steps ALTER COLUMN work_item_id DROP NOT NULL;
ALTER TABLE run_steps ADD CONSTRAINT run_steps_item_or_run CHECK (work_item_id IS NOT NULL OR run_id IS NOT NULL);

-- The auto-merge report gains v0.8's two blockers (3.2, 3.4; report only, inv-43 stands).
ALTER TABLE runs DROP CONSTRAINT runs_auto_merge_blockers;
ALTER TABLE runs
  ADD CONSTRAINT runs_auto_merge_blockers CHECK (
    auto_merge_blockers <@ ARRAY[
      'no-auto-merge-tier', 'not-approve-merge', 'app-not-listed', 'path-outside', 'too-many-lines',
      'required-status-missing', 'required-status-not-green', 'verify-not-pass', 'coverage-unknown',
      'coverage-red', 'dependency-manifest', 'agent-raised', 'not-a-run', 'diff-truncated', 'data-unavailable',
      'non-member', 'no-owner', 'below-ship'
    ]::text[]
  );

-- ---- factory_state: the install's operations facts (3.1, 3.6) ----

ALTER TABLE factory_state
  -- The last passed `factory-admin restore --check`; NULL: no lane but `session` starts (inv-82).
  ADD COLUMN restore_checked_at timestamptz,
  ADD COLUMN last_dump_at timestamptz,
  -- The last dump's name and its row counts per table, taken in the dump's own snapshot: the restore
  -- check compares against these (request ahead-v08-ops 4). Table names and numbers only.
  ADD COLUMN last_dump_name text CHECK (last_dump_name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' AND last_dump_name !~ '\.\.'),
  ADD COLUMN last_dump_counts jsonb CHECK (last_dump_counts IS NULL OR jsonb_typeof(last_dump_counts) = 'object'),
  ADD COLUMN last_offered_release text CHECK (last_offered_release ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  ADD COLUMN offered_at timestamptz,
  ADD CONSTRAINT factory_state_offered_pair CHECK ((last_offered_release IS NULL) = (offered_at IS NULL)),
  ADD CONSTRAINT factory_state_dump_triple CHECK (
    (last_dump_at IS NULL) = (last_dump_name IS NULL) AND (last_dump_name IS NULL) = (last_dump_counts IS NULL)
  );

-- ---- run_log: the opaque actor (3.5) ----

-- `person:<opaque id>[@door]` joins the v0.7 forms. V8-14's second migration drops `owner:<forge id>`
-- and `forge:<forge id>` once the rewrite below has run and every writer uses the opaque form.
ALTER TABLE run_log DROP CONSTRAINT run_log_actor_check;
ALTER TABLE run_log ADD CONSTRAINT run_log_actor_check CHECK (actor ~ ('^(service|owner:[1-9][0-9]{0,18}@(cli|slack|mcp)'
  || '|forge:[1-9][0-9]{0,18}'
  || '|person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(@(cli|slack|mcp))?)$'));

-- ---- Ring 0's mapping (3.2: "the mapping keeps old ASF-n keys readable"; V8-1, request V8-1 §5) ----
--
-- `factory-admin tracker export` gives an open Ring 0 item its tracker issue. The row keeps its
-- `ASF-n` key (its branches, sessions and log rows name it) and gains the issue's tracker ID and
-- key; `itemRef` finds it by either key. Set once, together with the tracker ID; no text.
ALTER TABLE work_items
  ADD COLUMN tracker_key text UNIQUE CHECK (tracker_key ~ '^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$'),
  ADD CONSTRAINT work_items_tracker_key_pair CHECK (tracker_key IS NULL OR (tracker_id IS NOT NULL AND tracker_key <> key));

CREATE FUNCTION work_items_tracker_key_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.tracker_key IS NOT NULL AND NEW.tracker_key IS DISTINCT FROM OLD.tracker_key THEN
    RAISE EXCEPTION 'work_items.tracker_key is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.tracker_key IS NULL AND NEW.tracker_key IS NOT NULL AND OLD.tracker_id IS NOT NULL THEN
    RAISE EXCEPTION 'work_items.tracker_key is set with the tracker ID' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_items_tracker_key_once BEFORE UPDATE ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_tracker_key_once();
REVOKE ALL ON FUNCTION work_items_tracker_key_once() FROM PUBLIC;

-- ---- the opaque-ID rewrite (3.5, §6; V8-1): once, here ----
--
-- Every forge ID the run log holds for a person becomes that person's `person_ids.opaque_id`: the
-- `actor` column (`owner:<id>@<door>` -> `person:<opaque>@<door>`, `forge:<id>` -> `person:<opaque>`)
-- and the four `data` fields that name one (`item.created.requesterId`, `request.refused.requesterId`,
-- `brief.accepted.acceptorId`, `session.takeover.ownerId`; no other event carries a person). The
-- run log is append-only; this is the one deliberate exception (v0.4 3.5's pattern): the row
-- trigger is off for the UPDATE statement only, inside this migration's transaction (the ALTER
-- holds the table's exclusive lock until commit, so no other session ever sees it off).
--
-- Who gets a link row: every forge ID that acted as a level-holder (until v0.8, the configured
-- owner): an `owner:` actor, an item's requester, a brief's acceptor, a takeover's owner. A forge ID
-- seen only as an outsider (a `forge:` review author, a refused requester) gets none (3.5: a refused
-- stranger never gets an ID): its actor becomes `service` and its `request.refused.requesterId`
-- null, so no forge ID of anyone stays in the log. `run_steps` holds no actor (§6 names it; nothing
-- to rewrite). `briefs.accepted_by` and `work_items.requester_id` stay until V8-14's migration.
-- A forge ID too long for bigint (never written: api's IDs are safe integers) is an outsider too.

CREATE FUNCTION pg_temp.launch_forge_id(v text) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN v ~ '^[1-9][0-9]{0,17}$' THEN v::bigint END
$$;

INSERT INTO person_ids (forge_id)
  SELECT DISTINCT f FROM (
    SELECT pg_temp.launch_forge_id(substring(actor from '^owner:([0-9]+)@')) AS f FROM run_log WHERE actor LIKE 'owner:%'
    UNION ALL
    SELECT pg_temp.launch_forge_id(data ->> 'requesterId') FROM run_log
      WHERE event = 'item.created' AND jsonb_typeof(data -> 'requesterId') = 'number'
    UNION ALL
    SELECT pg_temp.launch_forge_id(data ->> 'acceptorId') FROM run_log
      WHERE event = 'brief.accepted' AND jsonb_typeof(data -> 'acceptorId') = 'number'
    UNION ALL
    SELECT pg_temp.launch_forge_id(data ->> 'ownerId') FROM run_log
      WHERE event = 'session.takeover' AND jsonb_typeof(data -> 'ownerId') = 'number'
    UNION ALL
    SELECT accepted_by FROM briefs WHERE accepted_by IS NOT NULL
  ) s
  WHERE f IS NOT NULL
  ON CONFLICT (forge_id) DO NOTHING;

-- The opaque ID of a forge ID written as text, or NULL (an outsider: no link row).
CREATE FUNCTION pg_temp.launch_opaque(v text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT opaque_id::text FROM person_ids WHERE forge_id = pg_temp.launch_forge_id(v)
$$;

ALTER TABLE run_log DISABLE TRIGGER run_log_no_update_delete;

UPDATE run_log SET
  actor = CASE
    WHEN actor LIKE 'owner:%' THEN coalesce(
      'person:' || pg_temp.launch_opaque(substring(actor from '^owner:([0-9]+)@')) || substring(actor from '(@[a-z]+)$'),
      'service')
    WHEN actor LIKE 'forge:%' THEN coalesce('person:' || pg_temp.launch_opaque(substring(actor from '^forge:([0-9]+)$')),
      'service')
    ELSE actor
  END,
  data = CASE
    WHEN event IN ('item.created', 'request.refused') AND jsonb_typeof(data -> 'requesterId') = 'number'
      THEN jsonb_set(data, '{requesterId}', coalesce(to_jsonb(pg_temp.launch_opaque(data ->> 'requesterId')), 'null'::jsonb))
    WHEN event = 'brief.accepted' AND jsonb_typeof(data -> 'acceptorId') = 'number'
      THEN jsonb_set(data, '{acceptorId}', coalesce(to_jsonb(pg_temp.launch_opaque(data ->> 'acceptorId')), 'null'::jsonb))
    WHEN event = 'session.takeover' AND jsonb_typeof(data -> 'ownerId') = 'number'
      THEN jsonb_set(data, '{ownerId}', coalesce(to_jsonb(pg_temp.launch_opaque(data ->> 'ownerId')), 'null'::jsonb))
    ELSE data
  END
WHERE actor LIKE 'owner:%' OR actor LIKE 'forge:%'
   OR (event IN ('item.created', 'request.refused') AND jsonb_typeof(data -> 'requesterId') = 'number')
   OR (event = 'brief.accepted' AND jsonb_typeof(data -> 'acceptorId') = 'number')
   OR (event = 'session.takeover' AND jsonb_typeof(data -> 'ownerId') = 'number');

ALTER TABLE run_log ENABLE TRIGGER run_log_no_update_delete;

DROP FUNCTION pg_temp.launch_opaque(text);
DROP FUNCTION pg_temp.launch_forge_id(text);
