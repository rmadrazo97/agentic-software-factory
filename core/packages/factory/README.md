# @asf/factory

The ASF profile of the Open Factory Spec (profile 1), built for WP2a of `docs/poc/plan-ofs.md`. It
sits on top of `@asf/ofs`, which is pure OFS, and holds what ASF adds: the `x-asf` schemas, the
profile table and the fixed layout and path rules. Its dependencies are `ajv`, `ajv-formats`
and `zod` (only the tests import `zod` so far). `@asf/api` and `@asf/ofs` are dev dependencies, used by tests only.
It never imports `@asf/service`. Nothing here is reachable by the live service yet (plan-ofs §13).

| Layer | File | What it does |
|---|---|---|
| A1 x-asf schemas | `schemas/x-asf/*.schema.json`, `src/schemas.ts` | JSON Schema 2020-12 for every `x-asf` block (§6.3). Each object is `additionalProperties: false` and there are no nested `x-` keys. The files have no `$id`; each is registered with Ajv under its file name. `checkXAsf(schema, value, file, at)` validates one block. |
| A2 profile table | `src/profile-table.ts` | Puts every leaf of every OFS and `x-asf` schema in one of three classes: `enforced`, `inert` or `refused` (§6.2, P3). `classify(doc, path)` treats a leaf with no row as refused. `checkProfile(doc, value, file)` reports refused leaves (`unsupported-in-profile`) and any `x-` key other than `x-asf` at its attachment points (`foreign-extension`). |
| A3 layout and paths | `src/fixed.ts` | `checkLayout({paths, lockListed})` applies the §4.1 path rules to the git tree listing, with exact case: `unexpected-path`, `nested-factory-root`, `case-duplicate`, `unknown-stage-file`, and `unsupported-in-profile` for `scorers/` and `benchmarks/`. A lock-less tree (`lockListed: null`) skips only the lock-listed rules (§8.4). |

`src/schema-walk.ts` lists every leaf path of a schema document. It follows `$ref`s within and
across files, merges `allOf`/`anyOf`/`oneOf`/`then`/`else`, and stops at recursion (a nested
blueprint scope's `stages`). `schema-walk.test.ts` walks all 20 documents and fails on any leaf
without a row.

## The x-asf schemas

The `$defs` and field schemas are copied from the legacy `factory`, `policy` and `models` schemas
(`packages/spec/schemas/`) before WP9 deletes them. The DeployConfig fields that already have a home
(the team chat door, the sandbox settings, the harness digests) are written as JSON Schema here, and
tests prove that they match the zod schemas in `@asf/api`.

`x-asf.deployment` is the one open slot (`{type: object}`), and nothing validates it yet. The strict
`DeploySchema`, copied verbatim from `service/src/config.ts` into `@asf/api` `deploy.ts`, is not used
for it (see below). `schemas/x-asf/deployment.schema.json` is
generated from it with `z.toJSONSchema` and exists only for docs and the schema walk. A test fails if
the file goes stale. The service still uses its own copy until WP6a, and
`service/src/deploy-copy.test.ts` proves that the two copies agree.

`DeploySchema` is still the host-era shape: `sandbox` and `proxy` are required keys, and credentials
carry a `file`. So `checkXAsf` does not validate `x-asf.deployment` yet. The profile table already
sorts its leaves by plan-ofs §7.1:
- Bindings, trust anchors and secret files are `refused` in code. They move to `host.yaml`.
- Fields with an OFS home are `refused` here. For example, `schedules` becomes the automations' cron.

WP6a, the host split, brings the settings-half schema and the validation that goes with it.

## Fixtures

`fixtures/paths/accepted/*.json` and `fixtures/paths/rejected/*.json` are tree listings, each with its
expected diagnostics: `{description, lock: [paths] | null, paths, expect: [{code, file}]}`.

## Migration (WP2c)

`src/migrate/convert.ts` is the pure legacy → OFS converter of `factory migrate` (§11.1 steps 3–5).
It takes the parsed legacy `.factory/` documents and the raw host files (`service.yaml`, the Slack
door's `slack.yaml`, setup's state keys) and returns the OFS tree as documents, the `host.yaml`
document, the secret moves and notes. Every legacy host key has a §7.1 row; a key without one
refuses the conversion. It writes no workers, stage files, blueprint or lock v2 yet (WP3–WP5).
`secret-names.ts` derives the binding names; `parity.ts` holds `PARITY_IGNORED_PATHS` (empty) and
the two legacy-side normalisations of §1.4.

`test/corpus/<name>/` is the parity corpus (§14.1): a legacy tree, a fake `service.yaml` (and
`slack.yaml`, setup state), and the goldens `expected-ofs/.factory/**`, `expected-host.yaml`,
`expected-report.json` and `expected-diagnostics.json` (what today's OFS and profile layers say about
the converted tree). `UPDATE_CORPUS=1` rewrites the goldens. `parity.test.ts` is skipped until
WP2b's `fromOfs` exists.
