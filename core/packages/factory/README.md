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
the file goes stale. Since WP6a the service uses this copy and its own is deleted.

`DeploySchema` is still the host-era shape: `sandbox` and `proxy` are required keys, and credentials
carry a `file`. So `checkXAsf` does not validate `x-asf.deployment` yet. The profile table already
sorts its leaves by plan-ofs §7.1:
- Bindings, trust anchors and secret files are `refused` in code. They move to `host.yaml`.
- Fields with an OFS home are `refused` here. For example, `schedules` becomes the automations' cron.

WP6a, the host split, brings the settings-half schema and the validation that goes with it.

## Fixtures

`fixtures/paths/accepted/*.json` and `fixtures/paths/rejected/*.json` are tree listings, each with its
expected diagnostics: `{description, lock: [paths] | null, paths, expect: [{code, file}]}`.

## WP2b: guardrails, combine and the effective configuration

`src/view.ts` is the one seam: it reads a tree `@asf/ofs` loaded into the shapes the code copied
from the legacy reader expects (plan-ofs §5): the policy (`x-asf.policy` plus the App gates), the
default runner (`workerDefaults`), the sandbox (`networkPolicy` and the runner's `x-asf.isolation`,
§5.6 inverted), the model map (`plan` derived from `workerDefaults.harness.auth`, §5.5), and the
lanes (automations).

| Layer | File | Copied from (never moved) |
|---|---|---|
| combine (§5.2) | `src/combine/table.ts`, `src/combine.ts` | `S/combine/table.ts`, `S/combine.ts`; no pack policies, so no floor rule (§8.5); new row `ceilings.alerts` (min) |
| A4 guardrails | `src/guardrails.ts`, `src/app-skills.ts`, `src/cron.ts` | `S/guardrails.ts`, `S/app-skills.ts`, the per-repo subset rows, and the service's `parseCron` |
| A5 effective | `src/effective.ts` (`fromOfs`, `codeSettingsFromOfs`, `effectiveFromOfs`) | `S/effective.ts`, per the §5.9 table |
| helpers | `src/sandbox.ts`, `src/model-route.ts`, `src/model-map.ts` | the same names in `S/` |

`effectiveFromOfs(tree, {commit, controlRepo, packs})` runs A4 and then A5, and returns problems for a
refused tree; it never throws on input. The locked packs and the pack agent's tools are parameters
(`EffectivePacks`) until lock v2 (WP5) and `packFromVendored` (WP4) supply them. The code half of
the service config (`codeSettingsFromOfs`) is the settings half only; the merge with `host.yaml` is
WP6a's. A depcruise rule (`factory-imports-only-api-ofs`) keeps this package off `@asf/service` and
off the legacy `@asf/spec`.
## Migration (WP2c)

`src/migrate/convert.ts` is the pure legacy → OFS converter of `factory migrate` (§11.1 steps 3–5).
It takes the parsed legacy `.factory/` documents and the raw `service.yaml` (plus setup's state keys)
and returns the OFS tree as documents, the `host.yaml` document (valid for WP6a's
`HostConfigSchema`) and notes. Every legacy host key has a §7.1 row; a key without one refuses the
conversion. It writes no blueprint, workers or lock v2 (`factory install`, WP4, WP5).
It also applies §7.3's URL rule to every URL it moves into code (no userinfo, query or long opaque
run); the whole-tree secret scan of §11.1 step 3 is `factory migrate`'s (WP6c).
`secret-names.ts` derives the binding names; `parity.ts` holds §1.4's legacy-side normalisations
(for `factory migrate`), `normaliseForParity` (what the parity suite applies to both sides: secret
file paths stay paths) and `PARITY_IGNORED_PATHS`, each line naming the owner question that would
remove it.

`test/corpus/<name>/` is the parity corpus (§14.1): a legacy tree, a fake `service.yaml` (and
setup state), and the goldens `expected-ofs/.factory/**`, `expected-host.yaml`,
`expected-report.json` and `expected-diagnostics.json`. `UPDATE_CORPUS=1` rewrites the goldens (run
`biome check --write` after it). The parity suite is `core/e2e/src/ofs-parity.test.ts`: it needs the
legacy side (`@asf/spec`, `@asf/service`), which this package never imports.
