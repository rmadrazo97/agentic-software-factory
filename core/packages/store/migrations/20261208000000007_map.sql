-- Up Migration
-- v1.x MAP (docs/poc/plan-v1.x.md §4 "MAP"; request ahead-v1x-map §8; V1x contracts design §6).
-- Forward only. Cross-app items: one row per leg (one repo, one phase). Empty until a brief with
-- `crossApp` is accepted (inv-X-1). Last of the v1.x migrations, as it alters `runs`.
CREATE TABLE cross_app_legs (
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 6),
  phase text NOT NULL CHECK (phase IN ('expand', 'migrate', 'contract')),
  apps text[] NOT NULL CHECK (cardinality(apps) BETWEEN 1 AND 6),
  repo_owner text NOT NULL CHECK (repo_owner ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$'),
  repo_name text NOT NULL CHECK (repo_name ~ '^[A-Za-z0-9._-]{1,100}$'),
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned', 'running', 'open', 'merged', 'closed', 'refused')),
  run_id uuid NULL REFERENCES runs (id),
  pr_number integer NULL CHECK (pr_number > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, seq)
);
CREATE UNIQUE INDEX cross_app_legs_repo_phase
  ON cross_app_legs (work_item_id, lower(repo_owner), lower(repo_name), phase);

-- A merged leg stays merged (onboarding §6: "merged ones stay"; nothing is auto-reverted).
CREATE FUNCTION cross_app_legs_merged_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state = 'merged' AND NEW.state <> 'merged' THEN
    RAISE EXCEPTION 'cross_app_legs: a merged leg is final';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cross_app_legs_merged_final BEFORE UPDATE ON cross_app_legs
  FOR EACH ROW EXECUTE FUNCTION cross_app_legs_merged_final();
REVOKE ALL ON FUNCTION cross_app_legs_merged_final() FROM PUBLIC;
REVOKE ALL ON cross_app_legs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cross_app_legs TO asf_service;   -- no DELETE

-- One live run per leg instead of per item: a cross-app item runs its legs side by side. For an
-- ordinary item `cross_app_leg` is NULL and the index is the old one (coalesce 0). Item-less runs
-- (`schedule`, `alert`, `ask`, `replay`: V1x design §6) stay outside the index: they have no item to
-- hold one live run for, and the lane's own budget bounds them.
ALTER TABLE runs ADD COLUMN cross_app_leg smallint NULL CHECK (cross_app_leg BETWEEN 1 AND 6);
DROP INDEX runs_one_live_per_item;
CREATE UNIQUE INDEX runs_one_live_per_item ON runs (work_item_id, coalesce(cross_app_leg, 0))
  WHERE state IN ('queued', 'running', 'waiting') AND work_item_id IS NOT NULL;
