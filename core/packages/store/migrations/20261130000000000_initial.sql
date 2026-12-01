-- Up Migration
-- First migration of the Factory Core PoC v0.1 (docs/poc/plan.md §8). Forward only, so this
-- file has no reverse section. Later migrations are one timestamped file per pull request.
-- node-pg-migrate splits a .sql file at any comment line that starts with "up migration" or
-- "down migration" (any case): never begin a comment line with those words.
--
-- Enumerations are text with CHECK. Columns that hold codes (events, reasons, actors) are
-- checked to look like codes, so free text cannot enter the run log by mistake (§13 inv-15).
--
-- Roles. asf_service is a NOLOGIN group role that holds the service's grants. The service
-- connects as a login role that is a member of it, or runs SET ROLE asf_service; it must never
-- connect as the owner of these tables (the migrating role), because an owner bypasses grants.
-- Roles are cluster-wide and every test database shares one cluster, so creation is guarded.

DO $$
BEGIN
  CREATE ROLE asf_service NOLOGIN;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

-- Item text, stored apart so it can expire. Masked before it is written (§13 inv-15).
CREATE TABLE run_text (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('request', 'brief', 'report', 'review_brief', 'review_text')),
  body text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_text_expires_at ON run_text (expires_at);

-- Work item keys are ASF-<n>, from one sequence.
CREATE SEQUENCE work_item_key_seq AS bigint START 1;

CREATE TABLE work_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE DEFAULT ('ASF-' || nextval('work_item_key_seq')::text)
    CHECK (key ~ '^ASF-[1-9][0-9]*$'),
  app text NOT NULL CHECK (app ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  requester_id bigint NOT NULL,
  requester_login text NOT NULL CHECK (requester_login ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  state text NOT NULL DEFAULT 'created'
    CHECK (state IN ('created', 'triaged', 'queued', 'running', 'in_review', 'merged', 'failed', 'cancelled')),
  route text CHECK (route IN ('direct', 'brief', 'spec', 'program')),
  request_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER SEQUENCE work_item_key_seq OWNED BY work_items.key;
CREATE INDEX work_items_state ON work_items (state);

CREATE TABLE briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  version int NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('draft', 'accepted', 'superseded')),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  accepted_by bigint,
  accepted_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_item_id, version),
  -- An accepted brief records who accepted it and when; a draft has neither.
  CHECK (status <> 'accepted' OR (accepted_by IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK (status <> 'draft' OR (accepted_by IS NULL AND accepted_at IS NULL))
);
-- One accepted brief per item.
CREATE UNIQUE INDEX briefs_one_accepted ON briefs (work_item_id) WHERE status = 'accepted';
CREATE INDEX briefs_draft_expiry ON briefs (expires_at) WHERE status = 'draft';

-- The run table is the queue, claimed with FOR UPDATE SKIP LOCKED.
CREATE TABLE runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  brief_id uuid NOT NULL REFERENCES briefs (id),
  app text NOT NULL CHECK (app ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  lane text NOT NULL CHECK (lane ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  agent text NOT NULL CHECK (agent ~ '^([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?:)?[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  -- The spec's lane triggers, plus `retry` (a run made by `factory retry`, api RUN_TRIGGERS).
  trigger text NOT NULL CHECK (trigger IN ('backlog', 'schedule', 'request', 'alert', 'ci-failure',
    'dependency-update', 'security-update', 'session', 'retry')),
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'running', 'waiting', 'done', 'failed', 'cancelled')),
  wait_kind text CHECK (wait_kind IN ('ci', 'review')),
  reason text CHECK (reason IN ('limit', 'preflight', 'checks', 'harness', 'forbidden-path', 'hidden-text',
    'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed')),
  -- Decision 55: route seat only, delivered isolation poc-vm, egress open; all recorded.
  route text NOT NULL CHECK (route IN ('seat')),
  spend_note text NOT NULL CHECK (spend_note IN ('seat, uncounted')),
  isolation_delivered text NOT NULL CHECK (isolation_delivered IN ('vm', 'gvisor', 'container', 'poc-vm')),
  egress_delivered text NOT NULL CHECK (egress_delivered IN ('none', 'package-mirrors', 'open')),
  harness_type text NOT NULL CHECK (harness_type ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  harness_version text NOT NULL CHECK (harness_version ~ '^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$'),
  model_tier text NOT NULL CHECK (model_tier ~ '^tier/[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  model_id text NOT NULL CHECK (model_id ~ '^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$'),
  factory_commit text NOT NULL CHECK (factory_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  app_commit text NOT NULL CHECK (app_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  branch text NOT NULL CHECK (branch ~ '^factory/[A-Za-z0-9][A-Za-z0-9._/-]*$'),
  head_sha text CHECK (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  pr_number int CHECK (pr_number > 0),
  tier text CHECK (tier IN ('approve-merge', 'full-review')),
  fix_steps int NOT NULL DEFAULT 0 CHECK (fix_steps BETWEEN 0 AND 2),
  turns int NOT NULL DEFAULT 0 CHECK (turns >= 0),
  wall_ms bigint NOT NULL DEFAULT 0 CHECK (wall_ms >= 0),
  claimed_by text,
  claimed_at timestamptz,
  -- The claim lease while queued; the wait deadline while waiting on CI or review (§8: 14 days).
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- wait_kind is set exactly while the run waits; a reason only on a failed or cancelled run.
  CHECK ((state = 'waiting') = (wait_kind IS NOT NULL)),
  -- A waiting run always has its expiry: no wait holds a lane slot forever.
  CHECK (wait_kind IS NULL OR expires_at IS NOT NULL),
  CHECK (reason IS NULL OR state IN ('failed', 'cancelled')),
  CHECK (state <> 'failed' OR reason IS NOT NULL),
  CHECK ((claimed_by IS NULL) = (claimed_at IS NULL))
);
-- At most one live run per item (§10: the launcher and retry refuse while one is live).
CREATE UNIQUE INDEX runs_one_live_per_item ON runs (work_item_id) WHERE state IN ('queued', 'running', 'waiting');
CREATE INDEX runs_queue ON runs (created_at) WHERE state = 'queued';
CREATE INDEX runs_state ON runs (state);
CREATE INDEX runs_waiting_expiry ON runs (expires_at) WHERE state = 'waiting';

CREATE TABLE run_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid REFERENCES runs (id),
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  seq int NOT NULL CHECK (seq >= 1),
  kind text NOT NULL CHECK (kind IN ('triage', 'build', 'fix', 'verify')),
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'ok', 'failed', 'killed')),
  exit_code int,
  turns int CHECK (turns >= 0),
  reported_cost_usd numeric(12, 6) CHECK (reported_cost_usd >= 0),
  commit_sha text CHECK (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  -- sha256 of the step-scoped MCP token; the token itself is never stored.
  mcp_token_hash text UNIQUE CHECK (mcp_token_hash ~ '^[0-9a-f]{64}$'),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  -- Triage has no run row (decision 23); every other step belongs to a run.
  CHECK ((kind = 'triage') = (run_id IS NULL)),
  CHECK ((state = 'running') = (ended_at IS NULL)),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX run_steps_seq ON run_steps (run_id, seq) WHERE run_id IS NOT NULL;
CREATE INDEX run_steps_work_item ON run_steps (work_item_id);
-- One sandbox slot: at most one step runs at a time, triage included (§8). The advisory lock
-- serialises claims; this index makes a second running step impossible even if a lock is lost.
CREATE UNIQUE INDEX run_steps_one_running ON run_steps ((true)) WHERE state = 'running';

-- Append-only run log. Each state change writes its row in the same transaction (runtime 8).
-- data holds numbers, IDs and codes only, per event shape (api/src/events.ts).
CREATE TABLE run_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  work_item_id uuid REFERENCES work_items (id),
  run_id uuid REFERENCES runs (id),
  step_id uuid REFERENCES run_steps (id),
  event text NOT NULL CHECK (event ~ '^[a-z][a-z0-9]*([._-][a-z0-9]+)*$' AND length(event) <= 64),
  decision text CHECK (decision ~ '^[a-z][a-z0-9]*([._-][a-z0-9]+)*$' AND length(decision) <= 64),
  reason text CHECK (reason ~ '^[a-z][a-z0-9]*([._-][a-z0-9]+)*$' AND length(reason) <= 64),
  -- api's Actor: the service, the owner through a door (by forge id), or the forge.
  actor text NOT NULL CHECK (actor ~ '^(service|owner:[1-9][0-9]{0,18}@(cli|slack)|forge:[1-9][0-9]{0,18})$'),
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object')
);
CREATE INDEX run_log_work_item ON run_log (work_item_id, id) WHERE work_item_id IS NOT NULL;
CREATE INDEX run_log_run ON run_log (run_id, id) WHERE run_id IS NOT NULL;

-- Defence in depth behind the grants: nobody, the table owner included, updates, deletes or
-- truncates the run log. A later migration that needs retention replaces this deliberately.
CREATE FUNCTION run_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'run_log is append-only: % refused', TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER run_log_no_update_delete BEFORE UPDATE OR DELETE ON run_log
  FOR EACH ROW EXECUTE FUNCTION run_log_append_only();
CREATE TRIGGER run_log_no_truncate BEFORE TRUNCATE ON run_log
  FOR EACH STATEMENT EXECUTE FUNCTION run_log_append_only();

-- The factory's own state: one row.
CREATE TABLE factory_state (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  control_repo text,
  applied_commit text CHECK (applied_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  last_failed_commit text CHECK (last_failed_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  paused boolean NOT NULL DEFAULT false,
  pause_reason text,
  -- tier -> model ID; write-once per tier (checked at apply).
  model_map jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(model_map) = 'object')
);
INSERT INTO factory_state (id) VALUES (1);

-- Cached results of the CI credential check (§11), per .github tree SHA.
CREATE TABLE app_checks (
  app text NOT NULL CHECK (app ~ '^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'),
  check_name text NOT NULL CHECK (check_name ~ '^[a-z][a-z0-9]*([._-][a-z0-9]+)*$'),
  tree_sha text NOT NULL CHECK (tree_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  result text NOT NULL CHECK (result IN ('pass', 'fail')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app, check_name, tree_sha)
);

-- Grants. Least privilege; later migrations grant on what they add (no default privileges).
REVOKE ALL ON run_text, work_items, briefs, runs, run_steps, run_log, factory_state, app_checks FROM PUBLIC;
REVOKE ALL ON SEQUENCE work_item_key_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION run_log_append_only() FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO asf_service;
GRANT SELECT, INSERT, UPDATE ON work_items, briefs, runs, run_steps TO asf_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON run_text, app_checks TO asf_service;
GRANT SELECT, UPDATE ON factory_state TO asf_service;
GRANT USAGE ON SEQUENCE work_item_key_seq TO asf_service;
-- The run log: INSERT and SELECT only (§8).
GRANT SELECT, INSERT ON run_log TO asf_service;
