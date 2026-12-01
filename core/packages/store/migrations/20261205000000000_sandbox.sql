-- Up Migration
-- v0.6 "sandbox" (docs/poc/plan-v0.6.md §6). Forward only. A run records how its harness was
-- contained and how many of its requests the proxy denied; a step records the sandbox, proxy and
-- adapter it ran on (the reaper's and restart recovery's owned set, runtime 7); egress_denials
-- holds one row per run, host and port. `runs.egress_delivered` is unchanged: the initial CHECK
-- already holds all three values. `poc-vm` stays valid in `runs.isolation_delivered` here; V6-12's
-- second migration refuses it on INSERT, after the real conformance run (plan §8 wave E).
-- Beyond §6 (V6-0): the value checks of each new column, the run columns one-way (containment set
-- once, egress_denied only grows), a step's sandbox set once, and the denial table's index.

-- ---- runs ----

ALTER TABLE runs
  ADD COLUMN containment text CHECK (containment IN ('candidate-a', 'in-sandbox')),
  ADD COLUMN egress_denied integer NOT NULL DEFAULT 0 CHECK (egress_denied >= 0);

-- The fail reasons gain `isolation-unavailable` (no KVM: decision 18) and `proxy-lost` (requeue
-- attempts ran out after the run's proxy died, runtime 1), on runs and on items alike.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('limit', 'preflight', 'checks', 'harness',
  'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost'));
ALTER TABLE work_items DROP CONSTRAINT work_items_reason_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_reason_check CHECK (reason IN ('limit', 'preflight', 'checks',
  'harness', 'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost'));

CREATE FUNCTION runs_sandbox_one_way() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.containment IS NOT NULL AND NEW.containment IS DISTINCT FROM OLD.containment THEN
    RAISE EXCEPTION 'runs.containment is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.egress_denied < OLD.egress_denied THEN
    RAISE EXCEPTION 'runs.egress_denied only grows' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER runs_sandbox_one_way BEFORE UPDATE OF containment, egress_denied ON runs
  FOR EACH ROW EXECUTE FUNCTION runs_sandbox_one_way();

-- ---- run_steps: what the step ran on ----

-- IDs are adapter handle IDs (`[A-Za-z0-9-]+` by the seam; dots and underscores for proxies).
ALTER TABLE run_steps
  ADD COLUMN sandbox_id text CHECK (sandbox_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  ADD COLUMN proxy_id text CHECK (proxy_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  ADD COLUMN adapter text CHECK (adapter ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  -- A sandbox and its adapter go together; a proxy only beside a sandbox.
  ADD CONSTRAINT run_steps_sandbox_pair CHECK ((sandbox_id IS NULL) = (adapter IS NULL)),
  ADD CONSTRAINT run_steps_proxy_with_sandbox CHECK (proxy_id IS NULL OR sandbox_id IS NOT NULL);

CREATE FUNCTION run_steps_sandbox_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.sandbox_id IS NOT NULL AND NEW.sandbox_id IS DISTINCT FROM OLD.sandbox_id)
     OR (OLD.proxy_id IS NOT NULL AND NEW.proxy_id IS DISTINCT FROM OLD.proxy_id)
     OR (OLD.adapter IS NOT NULL AND NEW.adapter IS DISTINCT FROM OLD.adapter) THEN
    RAISE EXCEPTION 'a step''s sandbox, proxy and adapter are set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER run_steps_sandbox_once BEFORE UPDATE OF sandbox_id, proxy_id, adapter ON run_steps
  FOR EACH ROW EXECUTE FUNCTION run_steps_sandbox_once();

-- ---- egress_denials ----

-- One row per run, host and port; `count` adds up (the denial reader's upsert). `host` is a
-- destination a hostile run chose: masked and capped before storage (api `deniedHostLabel`), so
-- only a lowercase DNS name or dotted IPv4 fits. Kept 30 days, pruned with the run-log text (v0.4).
CREATE TABLE egress_denials (
  run_id uuid NOT NULL REFERENCES runs (id),
  host text NOT NULL CHECK (length(host) <= 253
    AND host ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'),
  port integer NOT NULL CHECK (port BETWEEN 0 AND 65535),
  internal boolean NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  first_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, host, port)
);
CREATE INDEX egress_denials_first_at ON egress_denials (first_at);

REVOKE ALL ON egress_denials FROM PUBLIC;
REVOKE ALL ON FUNCTION runs_sandbox_one_way() FROM PUBLIC;
REVOKE ALL ON FUNCTION run_steps_sandbox_once() FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON egress_denials TO asf_service;
