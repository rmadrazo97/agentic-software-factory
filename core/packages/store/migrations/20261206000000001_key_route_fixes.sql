-- Up Migration
-- v0.7 review fixes (core/.build/notes/v0.7-fixes.md). Forward only; applies over
-- 20261206000000000_key_route. V7-11's migration (plan §6 named it `…000001_seat_end`) takes a later
-- prefix.
-- - S3/C4/C6: count mode's harness-reported dollars per step (triage included), capped by the
--   service at the step's calls × the highest `maxCallUsd`, dated when written: the month and the
--   day sum them. Evidence ("reported, not counted"), set once, never part of `spend_usd`.
-- - S4: every admitted call is written at admit (`admitted_calls`), so a call the process never
--   recorded or closed (a crash, a failed close write) is charged by the budget sweep: no call
--   closes for free, across restarts. Insert-only.

-- ---- run_steps: count mode's reported dollars ----

ALTER TABLE run_steps
  ADD COLUMN reported_usd numeric(12, 6) CHECK (reported_usd >= 0),
  ADD COLUMN reported_at timestamptz,
  ADD CONSTRAINT run_steps_reported_dated CHECK ((reported_usd IS NULL) = (reported_at IS NULL));

CREATE INDEX run_steps_reported_at ON run_steps (reported_at) WHERE reported_usd IS NOT NULL;

CREATE FUNCTION run_steps_reported_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.reported_usd IS NOT NULL AND (NEW.reported_usd IS DISTINCT FROM OLD.reported_usd
     OR NEW.reported_at IS DISTINCT FROM OLD.reported_at) THEN
    RAISE EXCEPTION 'a step''s reported dollars are set once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER run_steps_reported_once BEFORE UPDATE ON run_steps
  FOR EACH ROW EXECUTE FUNCTION run_steps_reported_once();

-- ---- admitted_calls: every admit, before the call is forwarded (S4) ----

CREATE TABLE admitted_calls (
  step_id uuid NOT NULL REFERENCES run_steps (id),
  seq integer NOT NULL CHECK (seq >= 1),
  run_id uuid REFERENCES runs (id),
  mode text NOT NULL CHECK (mode IN ('count', 'usage')),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (step_id, seq)
);
CREATE INDEX admitted_calls_at ON admitted_calls (at);

CREATE FUNCTION admitted_calls_insert_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admitted_calls is insert-only' USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER admitted_calls_insert_only BEFORE UPDATE OR DELETE ON admitted_calls
  FOR EACH ROW EXECUTE FUNCTION admitted_calls_insert_only();

-- ---- grants ----

REVOKE ALL ON admitted_calls FROM PUBLIC;
REVOKE ALL ON FUNCTION run_steps_reported_once() FROM PUBLIC;
REVOKE ALL ON FUNCTION admitted_calls_insert_only() FROM PUBLIC;
GRANT SELECT, INSERT ON admitted_calls TO asf_service;
