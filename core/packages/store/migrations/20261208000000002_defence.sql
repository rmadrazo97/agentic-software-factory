-- Up Migration
-- v0.8 agentic defence (docs/poc/plan-v0.8-security.md §4, VS-0). Forward only. The fast lane's
-- start class and the cooldown exception on `runs`; the dependency watch's columns on `work_items`
-- and its daily rows. Nothing here holds text: classes, codes, keys, times and counts, plus one
-- shape-checked version and fixed-table lockfile paths. Every new column and table is empty while
-- the watch and the fast lane are off (inv-X-1).

-- ---- run_steps (TRG-4; VS-6) ----

-- An `alert` run's one `scan` step (no item; `startStep` pairs it with trigger `alert` only).
ALTER TABLE run_steps DROP CONSTRAINT run_steps_kind_check;
ALTER TABLE run_steps ADD CONSTRAINT run_steps_kind_check
  CHECK (kind IN ('triage', 'build', 'fix', 'verify', 'spec', 'onboard', 'scan'));

-- ---- runs (3.3; review B4, A6) ----

-- `security` is written at insert (VS-3's four sites), so `runs_meter_one_way` is unchanged: a class
-- is still set once and never changed. `alert` stays for old rows.
ALTER TABLE runs DROP CONSTRAINT runs_start_class_check;
ALTER TABLE runs
  ADD CONSTRAINT runs_start_class_check CHECK (start_class IN ('person-accepted', 'alert', 'background', 'security'));

-- The auto-merge report gains `cooldown-exception` (v0.8's 18 codes, then this one).
ALTER TABLE runs DROP CONSTRAINT runs_auto_merge_blockers;
ALTER TABLE runs
  ADD CONSTRAINT runs_auto_merge_blockers CHECK (
    auto_merge_blockers <@ ARRAY[
      'no-auto-merge-tier', 'not-approve-merge', 'app-not-listed', 'path-outside', 'too-many-lines',
      'required-status-missing', 'required-status-not-green', 'verify-not-pass', 'coverage-unknown',
      'coverage-red', 'dependency-manifest', 'agent-raised', 'not-a-run', 'diff-truncated', 'data-unavailable',
      'non-member', 'no-owner', 'below-ship', 'cooldown-exception'
    ]::text[]
  );

-- The one version the run's sandbox package-manager files except from the release age (the
-- advisory's named fixed version, decision 76). Set once, never changed.
ALTER TABLE runs ADD COLUMN cooldown_version text
  CHECK (cooldown_version ~ '^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$');

CREATE FUNCTION runs_cooldown_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.cooldown_version IS NOT NULL AND NEW.cooldown_version IS DISTINCT FROM OLD.cooldown_version THEN
    RAISE EXCEPTION 'runs.cooldown_version is set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER runs_cooldown_once BEFORE UPDATE ON runs
  FOR EACH ROW EXECUTE FUNCTION runs_cooldown_once();
REVOKE ALL ON FUNCTION runs_cooldown_once() FROM PUBLIC;

-- ---- work_items (review B2) ----

-- A `security-update` event item the watch opened carries raise-like state: more occurrences (the
-- next day's run, a forge alias), a close reason and time (the advisory withdrawn or fixed), and
-- `private` (a `MAL-` record). Evidence and regressions stay agent-only. Every other person's or
-- event item keeps v0.5's rule. (`IS NOT DISTINCT FROM`: a NULL `event_kind` must not pass the CHECK.)
ALTER TABLE work_items DROP CONSTRAINT work_items_person_plain;
ALTER TABLE work_items
  ADD CONSTRAINT work_items_person_plain CHECK (
    origin = 'agent'
    OR (event_kind IS NOT DISTINCT FROM 'security-update' AND evidence IS NULL AND evidence_tries = 0
        AND regression_of IS NULL)
    OR (NOT private AND evidence IS NULL AND evidence_tries = 0 AND occurrences = 1
        AND close_reason IS NULL AND closed_at IS NULL AND regression_of IS NULL)
  );

ALTER TABLE work_items
  -- `depKey()`: `security-update:<ecosystem>:<sha256 hex of package@version>`. Security items only.
  ADD COLUMN dep_key text CHECK (dep_key ~ '^security-update:[a-z]{2,16}:[0-9a-f]{64}$'),
  -- When the watch (or the forge poll) first saw the finding: the digest's hours run from here.
  ADD COLUMN dep_first_seen_at timestamptz,
  -- The advisory's publish time as the source gave it (shown in the pull request); may stay null.
  ADD COLUMN dep_published_at timestamptz,
  ADD CONSTRAINT work_items_dep_kind CHECK (dep_key IS NULL OR event_kind IS NOT DISTINCT FROM 'security-update'),
  ADD CONSTRAINT work_items_dep_seen CHECK ((dep_key IS NULL) = (dep_first_seen_at IS NULL)),
  ADD CONSTRAINT work_items_dep_published CHECK (dep_key IS NOT NULL OR dep_published_at IS NULL);

-- One open watch item per app and key (open: every state but merged and cancelled).
CREATE UNIQUE INDEX work_items_open_dep_key ON work_items (app, dep_key)
  WHERE dep_key IS NOT NULL AND state NOT IN ('merged', 'cancelled');

-- The three are set once (NULL -> value) and never change.
CREATE FUNCTION work_items_dep_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.dep_key IS NOT NULL AND NEW.dep_key IS DISTINCT FROM OLD.dep_key)
     OR (OLD.dep_first_seen_at IS NOT NULL AND NEW.dep_first_seen_at IS DISTINCT FROM OLD.dep_first_seen_at)
     OR (OLD.dep_published_at IS NOT NULL AND NEW.dep_published_at IS DISTINCT FROM OLD.dep_published_at) THEN
    RAISE EXCEPTION 'work_items.dep_* are set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_items_dep_once BEFORE UPDATE ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_dep_once();
REVOKE ALL ON FUNCTION work_items_dep_once() FROM PUBLIC;

-- ---- depwatch_runs: one row per app per daily run (the digest), insert-only ----

CREATE TABLE depwatch_runs (
  id bigserial PRIMARY KEY,
  app text NOT NULL CHECK (app ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$'),
  ran_at timestamptz NOT NULL DEFAULT now(),
  packages integer NOT NULL CHECK (packages >= 0),
  failed boolean NOT NULL,
  -- Lockfile paths from the fixed name table (`LOCKFILE_TABLE`, at most four folders deep).
  not_watched text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(not_watched) <= 64 AND array_to_string(not_watched, '') !~ '[^A-Za-z0-9._/-]'),
  not_checked integer NOT NULL CHECK (not_checked >= 0)
);
CREATE INDEX depwatch_runs_ran_at ON depwatch_runs (ran_at);
REVOKE ALL ON depwatch_runs FROM PUBLIC;
GRANT SELECT, INSERT ON depwatch_runs TO asf_service;
GRANT USAGE ON SEQUENCE depwatch_runs_id_seq TO asf_service;
