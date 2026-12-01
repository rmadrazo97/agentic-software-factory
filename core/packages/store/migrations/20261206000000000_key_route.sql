-- Up Migration
-- v0.7 "key route" (docs/poc/plan-v0.7.md §6). Forward only. The two key routes join `seat` (which
-- stays valid until V7-11's second migration refuses it on INSERT and UPDATE); a run records how its
-- calls are metered and what they cost; `model_calls` holds one row per call, insert-only, keyed by
-- step and `seq` (triage calls have no run); `budget_notices` keeps each notice to one; and
-- `credential_leases` records each key lease by name and host, never a value.
-- Beyond §6 (V7-0): the value checks of each new column; a run's route and meter facts fixed once
-- set and its sums only growing (inv-58, inv-67); a call's run equal to its step's run; a priced
-- call with tokens never $0 (inv-61); the budget queue as `runs.budget_queued_at` (a queued run
-- cannot carry a reason); `spend_note` null exactly on a key route.

-- ---- runs ----

ALTER TABLE runs DROP CONSTRAINT runs_route_check;
ALTER TABLE runs ADD CONSTRAINT runs_route_check CHECK (route IN ('seat', 'anthropic-api', 'openrouter'));

-- `spend_note` stays for `seat` rows (printed "seat, uncounted" until V7-11), unread on key routes.
ALTER TABLE runs ALTER COLUMN spend_note DROP NOT NULL;
ALTER TABLE runs ADD CONSTRAINT runs_spend_note_seat CHECK ((route = 'seat') = (spend_note IS NOT NULL));

-- The fail and cancel reasons gain `budget` (the 14-day budget queue) and `route-changed` (a run
-- whose route the applied model map no longer selects), on runs and on items alike.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('limit', 'preflight', 'checks', 'harness',
  'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed'));
ALTER TABLE work_items DROP CONSTRAINT work_items_reason_check;
ALTER TABLE work_items ADD CONSTRAINT work_items_reason_check CHECK (reason IN ('limit', 'preflight', 'checks',
  'harness', 'forbidden-path', 'hidden-text', 'interrupted', 'ci-check', 'sandbox', 'expired', 'killed', 'closed',
  'isolation-unavailable', 'proxy-lost', 'budget', 'route-changed'));

ALTER TABLE runs
  ADD COLUMN spend_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (spend_usd >= 0),
  ADD COLUMN reported_usd numeric(12, 6) CHECK (reported_usd >= 0),
  ADD COLUMN calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0),
  ADD COLUMN call_cap integer CHECK (call_cap > 0),
  ADD COLUMN budget_usd numeric(12, 6) CHECK (budget_usd > 0),
  ADD COLUMN meter_mode text CHECK (meter_mode IN ('count', 'usage')),
  ADD COLUMN start_class text CHECK (start_class IN ('person-accepted', 'alert', 'background')),
  ADD COLUMN budget_queued_at timestamptz,
  -- `seat` is never metered (decision 47's exception, until V7-11).
  ADD CONSTRAINT runs_no_meter_on_seat CHECK (route <> 'seat' OR (meter_mode IS NULL AND call_cap IS NULL
    AND budget_usd IS NULL AND spend_usd = 0 AND calls = 0)),
  -- Count mode stops on the call cap; usage mode on the dollar cap. Neither runs without its cap.
  ADD CONSTRAINT runs_count_has_cap CHECK (meter_mode IS DISTINCT FROM 'count' OR call_cap IS NOT NULL),
  ADD CONSTRAINT runs_usage_has_budget CHECK (meter_mode IS DISTINCT FROM 'usage' OR budget_usd IS NOT NULL),
  -- The budget queue holds queued runs only; a resume or a start clears it.
  ADD CONSTRAINT runs_budget_queued_while_queued CHECK (budget_queued_at IS NULL OR state = 'queued');

CREATE INDEX runs_budget_queue ON runs (budget_queued_at) WHERE budget_queued_at IS NOT NULL;

CREATE FUNCTION runs_meter_one_way() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.route IS DISTINCT FROM OLD.route THEN
    RAISE EXCEPTION 'runs.route is fixed when the run is made' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.meter_mode IS NOT NULL AND NEW.meter_mode IS DISTINCT FROM OLD.meter_mode)
     OR (OLD.start_class IS NOT NULL AND NEW.start_class IS DISTINCT FROM OLD.start_class)
     OR (OLD.budget_usd IS NOT NULL AND NEW.budget_usd IS DISTINCT FROM OLD.budget_usd)
     OR (OLD.call_cap IS NOT NULL AND NEW.call_cap IS DISTINCT FROM OLD.call_cap) THEN
    RAISE EXCEPTION 'a run''s meter mode, class and caps are set once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.spend_usd < OLD.spend_usd OR NEW.calls < OLD.calls
     OR (OLD.reported_usd IS NOT NULL AND (NEW.reported_usd IS NULL OR NEW.reported_usd < OLD.reported_usd)) THEN
    RAISE EXCEPTION 'a run''s spend, calls and reported dollars only grow' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER runs_meter_one_way BEFORE UPDATE ON runs
  FOR EACH ROW EXECUTE FUNCTION runs_meter_one_way();

-- ---- model_calls: one row per call, insert-only (inv-58) ----

-- `model` and `provider` come from the answer (provider data, not the sandbox's), checked for shape
-- only; `usd` is the price computed once with the row in force (`price_ref`: `<commit>:<model>`).
CREATE TABLE model_calls (
  run_id uuid REFERENCES runs (id),
  step_id uuid NOT NULL REFERENCES run_steps (id),
  seq integer NOT NULL CHECK (seq >= 1),
  model text CHECK (model ~ '^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$'),
  provider text CHECK (provider ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,127}$'),
  status integer NOT NULL CHECK (status BETWEEN 0 AND 599),
  input bigint CHECK (input >= 0),
  output bigint CHECK (output >= 0),
  cache_read bigint CHECK (cache_read >= 0),
  cache_write bigint CHECK (cache_write >= 0),
  usd numeric(12, 6) NOT NULL CHECK (usd >= 0),
  priced boolean NOT NULL,
  price_ref text NOT NULL CHECK (length(price_ref) BETWEEN 3 AND 200 AND price_ref ~ '^[0-9a-f]{40,64}:'),
  drift boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (step_id, seq),
  -- A priced call has every count, and with any token it is never $0 (inv-61).
  CHECK (NOT priced OR (input IS NOT NULL AND output IS NOT NULL AND cache_read IS NOT NULL
    AND cache_write IS NOT NULL)),
  CHECK (NOT priced OR usd > 0 OR input + output + cache_read + cache_write = 0)
);
CREATE INDEX model_calls_at ON model_calls (at);
CREATE INDEX model_calls_run ON model_calls (run_id) WHERE run_id IS NOT NULL;

CREATE FUNCTION model_calls_insert_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'model_calls is insert-only: % refused', TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER model_calls_no_update_delete BEFORE UPDATE OR DELETE ON model_calls
  FOR EACH ROW EXECUTE FUNCTION model_calls_insert_only();
CREATE TRIGGER model_calls_no_truncate BEFORE TRUNCATE ON model_calls
  FOR EACH STATEMENT EXECUTE FUNCTION model_calls_insert_only();

-- A call belongs to its step's run (null for triage): a record cannot charge another run.
CREATE FUNCTION model_calls_step_run() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.run_id IS DISTINCT FROM (SELECT run_id FROM run_steps WHERE id = NEW.step_id) THEN
    RAISE EXCEPTION 'model_calls.run_id must be its step''s run' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER model_calls_step_run BEFORE INSERT ON model_calls
  FOR EACH ROW EXECUTE FUNCTION model_calls_step_run();

-- ---- budget_notices: one per period and kind (3.3) ----

-- `period`: the month's first day for `p80` and `p100`, the day itself for `day` (UTC).
CREATE TABLE budget_notices (
  period date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('day', 'p80', 'p100')),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period, kind),
  CHECK (kind = 'day' OR extract(day FROM period) = 1)
);

-- ---- credential_leases: names only, never values (identity 7, 9) ----

CREATE TABLE credential_leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid REFERENCES runs (id),
  step_id uuid NOT NULL REFERENCES run_steps (id),
  name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  host text NOT NULL CHECK (length(host) <= 253
    AND host ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK (ended_at IS NULL OR ended_at >= issued_at)
);
CREATE INDEX credential_leases_open ON credential_leases (step_id) WHERE ended_at IS NULL;

CREATE FUNCTION credential_leases_end_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.step_id IS DISTINCT FROM OLD.step_id OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.host IS DISTINCT FROM OLD.host OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
     OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION 'a lease only ends, once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credential_leases_end_once BEFORE UPDATE ON credential_leases
  FOR EACH ROW EXECUTE FUNCTION credential_leases_end_once();

REVOKE ALL ON model_calls, budget_notices, credential_leases FROM PUBLIC;
REVOKE ALL ON FUNCTION runs_meter_one_way() FROM PUBLIC;
REVOKE ALL ON FUNCTION model_calls_insert_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION model_calls_step_run() FROM PUBLIC;
REVOKE ALL ON FUNCTION credential_leases_end_once() FROM PUBLIC;
GRANT SELECT, INSERT ON model_calls, budget_notices TO asf_service;
GRANT SELECT, INSERT ON credential_leases TO asf_service;
GRANT UPDATE (ended_at) ON credential_leases TO asf_service;
