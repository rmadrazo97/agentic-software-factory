# ahead-v08-kit: `packs/kit/**` and `scripts/promote.sh` (V8-12)

Built ahead for v0.8 in an isolated worktree. Plan: `docs/poc/plan-v0.8.md` 3.1 (the mirror job),
3.3 (the release step), 3.6 (rings), 3.7 (the compliance kit), §8 row V8-12. Sources: operator model
"Releases: two rings"; compliance (the sheet, cover pages, licence check); security "Supply chain";
signals "close the loop"; `packages/tracker-github` (status mapping, `factory:merged`) and
`packages/release` (rules), both built ahead in other worktrees.

## What it is

| File | Installed at (client) | Plan |
|---|---|---|
| `packs/kit/ci/release-mark.yml`, `release-mark.mjs` | `.github/workflows/release-mark.yml`, `.github/release-mark/` | 3.3 |
| `packs/kit/ci/mirror.yml` | `.github/workflows/factory-mirror.yml` | 3.1 |
| `packs/kit/ci/licence-check.yml`, `licence-check.mjs`, `licence-policy.yml` | `.github/workflows/`, `.github/licence-check/`, `.github/licence-policy.yml` | 3.7 |
| `packs/kit/update-bot/renovate.json`, `factory-release.example.yaml` | `renovate.json`, `factory-release.yaml` | 3.6 |
| `packs/kit/fleet.example.yaml` | (template; the real list is in our private ops repo) | 3.6 |
| `packs/kit/compliance/{sheet,dpa-cover-page,services-cover-page}.md` | sheet under `.factory/` (or `.github/`, CS-1) | 3.7 |
| `core/scripts/promote.sh` | ours, run by a person | 3.6 |
| `packs/kit/test/*.test.mjs`, `fake-github.mjs`, `helpers.mjs` | not shipped | tests |

No service code, no npm dependency, nothing a client must install but Node 22 and git. Tests are
`node:test` (no workspace needed): `node --test 'packs/kit/test/*.test.mjs'`.

## Acceptance → tests (78 tests, 4 files)

| Acceptance / rule | Test |
|---|---|
| `release-mark.mjs` on the fake issues server | `release-mark.test.mjs` (13 cases: the real entry point, a real git history, `FakeGitHub` from GitHub's REST docs) |
| Complete only "Merged", reopen only completed, nothing for open/cancelled/unknown/other prefix | `… forward deploy`, `older version`, `pull request, transferred or missing issue` |
| No commit text reaches the tracker or the log (canary) | `no commit text reaches the tracker or the log` |
| The job's own token: App JWT verified (RS256, iss, exp), minted for the tracker repo only with Issues write only, revoked at the end (also on failure); the job's `GITHUB_TOKEN` never reaches the tracker | `mints the job its own token…`, `one unreadable item…` |
| Every read before the first write; a failed read writes nothing | `one unreadable item writes nothing at all` |
| Refused with no write: not a successful deployment of the environment, no/two version tags, bad setting | three `refuses …` cases |
| Port parity with `@asf/release` `planReleaseMark` | `parity …`: 3000 random deployments + edge cases; a mutated port fails it (checked by hand) |
| `actionlint` | `kit.test.mjs :: pass actionlint` (actionlint 1.7.12 by checksum, as core CI; shellcheck on) |
| Every action pinned by full commit SHA | `kit.test.mjs :: pins every action…`: only `actions/checkout` and `actions/setup-node`, at core.yml's SHAs, with the version comment |
| Workflow rules | empty/read-only top permissions; no `pull_request_target`/`workflow_run`; `persist-credentials: false`; no `${{ }}` in a script; a `curl` only with `sha256sum -c` in the same step; only release-mark reads a secret, behind `environment: release-mark` |
| The mirror's pin check | its run block executed by bash on good and hostile `factory-release.yaml` lines and destinations |
| `promote.sh` refuses a 3-day-old release | `promote.test.mjs :: refuses a 3-day-old release`: exit 3, `soak-too-short`, crane not called, no tag, no file written |
| `promote.sh`: security one day only with `--security` on a security record; ERROR page / failed-run rise halts (record written, nothing moved); not in CI; second person; stale counts; dry run; moves crane tag + pack tag, writes `ring0Notes` | the other 8 `promote.sh` cases |
| `promote.sh` shellcheck clean | `kit.test.mjs` and `core/scripts/lint-sh.sh` (covers `scripts/*.sh`) |
| Licence gate | `licence-check.test.mjs`: strict policy format (a typo is red), expressions (AND/OR/WITH, malformed = refused), no licence / no purl / no packages = red, exceptions by purl |
| Compliance templates | K1 banner on each; every sheet block of compliance; never "every change is reviewed by a person" |
| Update bot | no automerge anywhere; digest moves only; regexes match the pin and a `ref: <sha>  # stable` pack, and nothing unpinned |

In CI (`CI=true`) a missing `@asf/release` build or missing actionlint fails, never skips.

## Choices (ours), one line each

- `release-mark.mjs` carries a dependency-free port of `planReleaseMark` (clients run it with no workspace); the parity test against the built `@asf/release` is what keeps one source of rules. No bundle of zod in a client's `.github/`.
- Trigger: `deployment_status` (success, environment `FACTORY_PRODUCTION_ENVIRONMENT`, default `production`), plus `workflow_call` with the deployed SHA for deploy workflows that emit no deployment status.
- Version = the one tag `<FACTORY_TAG_PREFIX>X.Y.Z` on the deployed commit; previous version = the newest earlier successful deployment of the same environment (GitHub Deployments API). First deploy: all history, at most 1000 commits, more is refused.
- Tracker writes use a client-owned `release-mark` App (Issues write, tracker repo only), its key an environment secret; the token is minted by the script (no third-party action) and revoked at the end. Never the factory's App.
- Writes per item: comment, then state (`closed`/`completed` or `open`). The `factory:merged` label is never touched (the service owns it); a reopened item after an older-version deploy reads "Merged" again and completes on the next forward deploy.
- `APP_ROOT` must be set; `.` is the whole repo. An unset root is a refusal, never "every commit".
- Mirror: `crane` 0.20.7 by the sha256 in its release `checksums.txt`; copy `source@digest` to `<FACTORY_MIRROR_IMAGE>:sha256-<hex>` and check the copy's digest. GHCR login with the job's token; other registries swap in their OIDC login.
- Pin file `factory-release.yaml` (one line `image: <repo>:stable@sha256:<hex>`); packs pinned in `.factory/factory.yaml` as `ref: <commit>  # stable`. Update bot = Renovate config (custom regex managers, docker and git-refs datasources); promote.sh moves `stable` as a lightweight git tag so `git-refs` reads the commit.
- `promote.sh`: every rule is `@asf/release` `promoteToStable`; the script refuses in CI (`CI`/`GITHUB_ACTIONS` set), moves the image tag then the pack tag, writes record, channel and notes last (rerun-safe). No clock override exists, so a test cannot be used to skip the soak.
- Licence check: ScanCode 32.5.0 release tarball by sha256 (`--package` over the installed dependencies, `npm ci --ignore-scripts` as the editable app step); the judge and policy come from the PR's base commit. Policy is a strict YAML subset (two lists), so a mistake is red, never a wider policy. Zero packages found is red.
- Licence policy starting list: mit, apache-2.0, bsd-new, bsd-simplified, isc, 0bsd, zlib, python, unlicense, cc0-1.0, for counsel and the client to edit.

## Not verified here (wave D or a spike)

- That GitHub fires `deployment_status` for Actions-environment deployments made with the job token (hence the `workflow_call` path).
- Renovate's `git-refs` digest update for a tag name, and the `managerFilePatterns` field name on the client's Renovate version.
- ScanCode's JSON on a real run (`packages[].purl`, `declared_license_expression`): the fixtures follow its docs; running the downloaded tool here was not permitted.
- The release dates of the two pinned actions (same SHAs as core CI) and of crane 0.20.7 / ScanCode 32.5.0 (PyPI shows 32.5.0 on 2026-01-15).

## Not here (owned elsewhere)

`value-rerun.yml` (3.4; needs `heartbeat` and the statistics package, call 6); the ring-0 counts
source for `--signals` (V8-11, request 4); install reading the pin (V8-11, request 3); onboarding's
checklist and `mergeTiers.*.require` proposal (V8-7, request 5).

## Verification (this worktree)

`node --test 'packs/kit/test/*.test.mjs'` with `ACTIONLINT` and `ASF_RELEASE_DIST` (the
`@asf/release` build in worktree agent-a0f596c8dfda5b7a1): 78 passed. Biome (core config) over
`packs/kit`: clean. `shellcheck --severity=style` on `promote.sh`: clean; `scripts/lint-sh.sh`: ok.
actionlint 1.7.12 on the three workflows: clean. No TypeScript, so no `tsc`/dependency-cruiser change.
