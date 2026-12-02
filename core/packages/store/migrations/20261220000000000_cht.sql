-- Up Migration
-- v1.x CHT (docs/poc/plan-v1.x.md §4 "CHT"; V1x contracts design §4, §6). Forward only. One row per
-- linked chat account. Empty until a person links on the accept page while `DeployConfig.chat` is
-- set (inv-X-1). `person` is v0.8's opaque person ID, never a forge ID, login or name: forgetting
-- the person (`factory-admin forget`) drops the link with the `person_ids` row. Both columns are
-- unique (ours): one chat account per person and one person per chat account.
CREATE TABLE chat_links (
  chat_user text PRIMARY KEY CHECK (chat_user ~ '^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$'),
  person uuid NOT NULL UNIQUE REFERENCES person_ids (opaque_id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON chat_links FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON chat_links TO asf_service;
