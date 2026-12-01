-- Up Migration
-- v0.5 "gates" (docs/poc/plan-v0.5.md §6). Forward only. Agent-raised items live in work_items
-- (origin 'agent', no requester until a person accepts), their occurrences in raise_occurrences,
-- and each run keeps its latest auto-merge report (report only: runs.tier keeps its two values,
-- inv-43). Caps and blocks are counted on read under RAISE_LOCK (plan 3.1); the unique indexes and
-- triggers below are the backstops. Beyond §6 (V5-0, request ahead-v05-raise §4): evidence_tries,
-- the value checks of each new column, and the indexes the admitting transaction reads by.

-- ---- work_items: origin and the raise columns ----

ALTER TABLE work_items
  ADD COLUMN origin text NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'agent')),
  -- The raising agent, stamped from the run (`runs.agent`'s pattern); never input.
  ADD COLUMN raised_by text
    CHECK (raised_by ~ '^([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?:)?[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  ADD COLUMN raised_run_id uuid REFERENCES runs (id),
  -- Opaque, never shown, posted or exported (plan 3.1 step 2): the pattern admits no free text.
  ADD COLUMN dedupe_key text CHECK (dedupe_key ~ '^[A-Za-z0-9._:/@#-]{1,128}$'),
  ADD COLUMN private boolean NOT NULL DEFAULT false,
  -- NULL until the evidence check has run, then set once (inv-40).
  ADD COLUMN evidence text CHECK (evidence IN ('checked', 'unverified')),
  -- Checks cut short by pause, kill or the reaper (plan 3.2: after three, `unverified`).
  ADD COLUMN evidence_tries smallint NOT NULL DEFAULT 0 CHECK (evidence_tries BETWEEN 0 AND 3),
  ADD COLUMN occurrences integer NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  ADD COLUMN close_reason text CHECK (close_reason IN ('wrong', 'not-worth-it', 'duplicate', 'later', 'expired')),
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN regression_of uuid REFERENCES work_items (id);

-- An agent item has no requester until a person accepts it; the accepter becomes requester once.
ALTER TABLE work_items ALTER COLUMN requester_id DROP NOT NULL;
ALTER TABLE work_items ALTER COLUMN requester_login DROP NOT NULL;

ALTER TABLE work_items
  ADD CONSTRAINT work_items_requester CHECK (origin = 'agent' OR requester_id IS NOT NULL),
  ADD CONSTRAINT work_items_requester_pair CHECK ((requester_id IS NULL) = (requester_login IS NULL)),
  -- The three raise columns are set exactly when origin = 'agent'.
  ADD CONSTRAINT work_items_raise_columns CHECK (
    (origin = 'agent') = (raised_by IS NOT NULL)
    AND (origin = 'agent') = (raised_run_id IS NOT NULL)
    AND (origin = 'agent') = (dedupe_key IS NOT NULL)
  ),
  -- A person's item carries none of the raise state.
  ADD CONSTRAINT work_items_person_plain CHECK (
    origin = 'agent'
    OR (NOT private AND evidence IS NULL AND evidence_tries = 0 AND occurrences = 1
        AND close_reason IS NULL AND closed_at IS NULL AND regression_of IS NULL)
  ),
  -- Closed is `cancelled` with a reason (plan 3.3); the reason and its time go together.
  ADD CONSTRAINT work_items_close_state CHECK (close_reason IS NULL OR state = 'cancelled'),
  ADD CONSTRAINT work_items_closed_pair CHECK ((close_reason IS NULL) = (closed_at IS NULL)),
  -- One admitted raise per run: at most one item per raising run (occurrences: UNIQUE (run_id) below).
  ADD CONSTRAINT work_items_raised_run_id_key UNIQUE (raised_run_id);

-- One open item per (app, private, key): open is every state but merged and cancelled (3.3).
CREATE UNIQUE INDEX work_items_open_dedupe ON work_items (app, private, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND state NOT IN ('merged', 'cancelled');
-- What the admitting transaction reads: matches in any state, the agent's UTC day, the undecided
-- count; and what the evidence tick reads.
CREATE INDEX work_items_dedupe ON work_items (app, private, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX work_items_agent_day ON work_items (raised_by, private, created_at) WHERE origin = 'agent';
CREATE INDEX work_items_agent_undecided ON work_items (private)
  WHERE origin = 'agent' AND state IN ('created', 'triaged');
CREATE INDEX work_items_evidence_due ON work_items (created_at) WHERE origin = 'agent' AND evidence IS NULL;

-- One-way columns (inv-42, plan 3.1 step 5, store invariants 4 and 5): origin never changes;
-- private never goes true -> false; the raise columns never change; evidence is set once; the
-- requester is set once; occurrences and tries only grow. For every role, the owner included.
CREATE FUNCTION work_items_one_way() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.origin IS DISTINCT FROM OLD.origin THEN
    RAISE EXCEPTION 'work_items.origin never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.private AND NOT NEW.private THEN
    RAISE EXCEPTION 'work_items.private never goes back to false' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.raised_by IS DISTINCT FROM OLD.raised_by
     OR NEW.raised_run_id IS DISTINCT FROM OLD.raised_run_id
     OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key
     OR NEW.regression_of IS DISTINCT FROM OLD.regression_of THEN
    RAISE EXCEPTION 'the raise columns never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.evidence IS NOT NULL AND NEW.evidence IS DISTINCT FROM OLD.evidence THEN
    RAISE EXCEPTION 'work_items.evidence is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.requester_id IS NOT NULL
     AND (NEW.requester_id IS DISTINCT FROM OLD.requester_id
          OR NEW.requester_login IS DISTINCT FROM OLD.requester_login) THEN
    RAISE EXCEPTION 'the requester is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.occurrences < OLD.occurrences OR NEW.evidence_tries < OLD.evidence_tries THEN
    RAISE EXCEPTION 'occurrences and evidence tries only grow' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_items_one_way BEFORE UPDATE ON work_items
  FOR EACH ROW EXECUTE FUNCTION work_items_one_way();

-- ---- raise_occurrences ----

-- A match on an open item adds an occurrence and uses no cap (3.3). One per run, like an item.
CREATE TABLE raise_occurrences (
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  run_id uuid NOT NULL REFERENCES runs (id),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, run_id),
  UNIQUE (run_id)
);
REVOKE ALL ON raise_occurrences FROM PUBLIC;
GRANT SELECT, INSERT ON raise_occurrences TO asf_service;

-- One admitted call per run across both tables (inv-39 backstop): a run that made an item adds
-- no occurrence and the reverse; an occurrence belongs to an agent item. A unique violation, as
-- the store maps it, so a caller that skipped RAISE_LOCK still gets a refusal, never a second row.
CREATE FUNCTION raise_one_per_run() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'raise_occurrences' THEN
    IF EXISTS (SELECT 1 FROM work_items WHERE raised_run_id = NEW.run_id) THEN
      RAISE EXCEPTION 'one admitted raise per run' USING ERRCODE = 'unique_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM work_items WHERE id = NEW.work_item_id AND origin = 'agent') THEN
      RAISE EXCEPTION 'an occurrence belongs to an agent item' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.raised_run_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM raise_occurrences WHERE run_id = NEW.raised_run_id) THEN
    RAISE EXCEPTION 'one admitted raise per run' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER raise_occurrences_one_per_run BEFORE INSERT ON raise_occurrences
  FOR EACH ROW EXECUTE FUNCTION raise_one_per_run();
CREATE TRIGGER work_items_one_raise_per_run BEFORE INSERT ON work_items
  FOR EACH ROW EXECUTE FUNCTION raise_one_per_run();

-- ---- runs: the latest auto-merge report (3.6, report only) ----

ALTER TABLE runs
  ADD COLUMN would_auto_merge boolean,
  ADD COLUMN auto_merge_blockers text[];
ALTER TABLE runs
  ADD CONSTRAINT runs_auto_merge_pair CHECK ((would_auto_merge IS NULL) = (auto_merge_blockers IS NULL)),
  ADD CONSTRAINT runs_auto_merge_would CHECK (
    would_auto_merge IS NULL OR would_auto_merge = (cardinality(auto_merge_blockers) = 0)
  ),
  ADD CONSTRAINT runs_auto_merge_blockers CHECK (
    auto_merge_blockers <@ ARRAY[
      'no-auto-merge-tier', 'not-approve-merge', 'app-not-listed', 'path-outside', 'too-many-lines',
      'required-status-missing', 'required-status-not-green', 'verify-not-pass', 'coverage-unknown',
      'coverage-red', 'dependency-manifest', 'agent-raised', 'not-a-run', 'diff-truncated', 'data-unavailable'
    ]::text[]
  );

-- ---- run_text: the raised payload ----

ALTER TABLE run_text DROP CONSTRAINT run_text_kind_check;
ALTER TABLE run_text ADD CONSTRAINT run_text_kind_check
  CHECK (kind IN ('request', 'brief', 'report', 'review_brief', 'review_text', 'question', 'answer', 'onboard_report', 'raised'));
