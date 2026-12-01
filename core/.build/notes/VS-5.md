# VS-5: Kit (plan-v0.8-security §5)

## Built
- `packs/kit/log-watch/SETUP.md`: one page per app, the design's eight steps. Generic (decision 77):
  any tool that can POST the six fixed fields with `Authorization: Bearer`; one generic `curl` test
  post, no vendor. Token created into a 0600 file (`openssl rand -hex 32`, 64 bytes), rotation
  (when, four steps, what is lost in between), off switch. States decision 79 and that alert runs
  never use route `seat` (key route only; tested with fakes locally).
- `packs/kit/log-watch/rules.example.yaml`: three rules, installed as `.github/log-watch/rules.yaml`.
- `packs/kit/compliance/sheet.md`: new block `## Security watches`, OSV (`api.osv.dev`) and log watch.
- `docs/getting-started/06-security.md`, linked from the guide's README table.
- Test `packs/kit/test/log-watch.test.mjs` (node --test, CI's kit step): the `rules.yaml` lint
  (core-schema YAML, no duplicate keys, anchors, aliases, tags or second documents, then the built
  `@asf/api` `LogRulesSchema`) on the example, 21 rule files that must fail, and an app's own file
  via `LOG_WATCH_RULES=<path>`; SETUP.md's `deploy` snippet against `LOG_WATCH_ALERT_FIELDS`,
  `TokenSecretSchema`, `HOOK_AUTHS`; its curl body against the field kinds and the example rules;
  OSV in the sheet. `kit.test.mjs` `KIT_FILES` gained the two new files (one-line registry edit).

## For VS-1 (assumptions SETUP.md makes; change the page if they differ)
- Token auth needs only `Authorization: Bearer` and `Content-Type: application/json`; no `x-asf-*`
  header. The ledger key is the body's `alert_id`.
- The token file is written without a trailing newline (`tr -d '\n'`); the service reads it at start.

## Noticed, not mine
- docs/security/README.md says the raise key is `log:<app>:<rule>`; `logRaiseKey` returns `log:<app>#<rule>`.
