-- Up Migration
-- v0.4 "observation" (docs/poc/plan-v0.4.md §6). Forward only: one table, two columns, one check,
-- a clamp of old text expiries, the run log's trigger function replaced deliberately, one index
-- and two grants. Nothing here reads or writes a forge ID into a new place: person_ids holds the
-- configured owner's row only, created by the service on first use (plan 3.1 step 6).

-- The ID-to-person row (telemetry "user.id"): the opaque UUID that leaves in traces stands for one
-- forge ID, which never leaves. Deleting the row is how the mapping is forgotten.
CREATE TABLE person_ids (
  opaque_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  forge_id bigint NOT NULL UNIQUE CHECK (forge_id > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON person_ids FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON person_ids TO asf_service;

-- The export cursor (3.1 step 2): the highest run_log id exported or counted lost. The service
-- already holds SELECT and UPDATE on factory_state.
ALTER TABLE factory_state ADD COLUMN export_cursor bigint NOT NULL DEFAULT 0;

-- Brief bodies expire too (3.4 step 2): the body becomes '{}' and redacted_at is set; sha256,
-- version and acceptor stay. A redacted brief can never carry a body again.
ALTER TABLE briefs ADD COLUMN redacted_at timestamptz;
ALTER TABLE briefs ADD CONSTRAINT briefs_redacted_body CHECK (redacted_at IS NULL OR body = '{}'::jsonb);

-- No run_text check (plan §6: created_at is the database clock, expires_at the service's): the
-- constant TEXT_TTL_DAYS and the sweep's database-clock backstop hold the 30 days. Rows written
-- before v0.4 with a longer expiry are clamped once, here.
UPDATE run_text SET expires_at = created_at + interval '30 days' WHERE expires_at > created_at + interval '30 days';

-- Run-log retention (3.5, decision 27): UPDATE and TRUNCATE stay refused for every role, the table
-- owner included. DELETE passes only for a row older than 12 months by the database clock, sent
-- or not. The one function serves the row trigger and the TRUNCATE statement trigger, so it tests
-- TG_OP before it touches OLD (unset for a statement trigger), and returns OLD for an allowed
-- delete (a NULL return would skip the delete silently). It reads no table; nothing references
-- run_log, so a delete cascades nowhere.
CREATE OR REPLACE FUNCTION run_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.at < now() - interval '12 months' THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'run_log is append-only: % refused', TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;
GRANT DELETE ON run_log TO asf_service;
CREATE INDEX run_log_at ON run_log (at);
-- The digest reads by event and time (3.2): its heartbeat events, its refusal counts (summed in
-- SQL) and the week's `digest.posted` claim. With this index a log flooded with other events
-- costs those reads nothing (v0.4 review M1; added before v0.4 reached any database).
CREATE INDEX run_log_event_at ON run_log (event, at);
