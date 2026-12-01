-- Up Migration
-- v0.8 decision 63 (OP-2, Round 11): the service reads the update bot's open pull request through the
-- forge and records the offer. The bot moves the pinned image digest of `factory-release.yaml`, so the
-- offered release is that digest (`sha256:<64 hex>`); a release name (`<n>.<n>.<n>`) stays valid.
-- Forward only. Ring 0 skips it with `request_text_out` on the first pass (README, Ring 0 upgrade).
ALTER TABLE factory_state DROP CONSTRAINT IF EXISTS factory_state_last_offered_release_check;
ALTER TABLE factory_state ADD CONSTRAINT factory_state_last_offered_release_check
  CHECK (last_offered_release ~ '^([0-9]+\.[0-9]+\.[0-9]+|sha256:[0-9a-f]{64})$');
