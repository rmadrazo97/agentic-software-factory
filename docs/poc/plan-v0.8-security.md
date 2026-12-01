# v0.8 amendment: agentic defence

> **Status: v1, 2026-12-01, for [decision 74](../decisions/README.md).** Fixes [review A](reviews/review-security-v08-A.md) and [review B](reviews/review-security-v08-B.md) (§10). It amends the [v0.8 plan](plan-v0.8.md) and moves parts of two [v1.x](plan-v1.x.md) modules. Design: [security, Agentic defence](../security/README.md#agentic-defence). Own choices: *(ours)*.
>
> **It supersedes** v0.8 §2's "Out" items `alert`, the security pack, the script monitor and the private-raise page; v0.8's call 3; and TRG's alert half and SEC in v1.x.
>
> **Numbering.** inv-85 to inv-92; scenarios (ce) to (ch) and (cj) to (cl), since `core/e2e/src` holds (cc) and (cd) and "(ci)" is a run state in [plan.md](plan.md); migrations `20261208000000000` to `…002`, after HEAD's `20261207000000003`.

## 1. Goal and "you can now"

**Goal.** A `critical` or `high` advisory on a dependency becomes a fix pull request, ready for a person, within a day of the watch first seeing it. A production alert from one app reaches a person with a verdict, and no agent reads raw logs.

```
factory-admin depwatch --app shop   # the daily job, now
factory digest                      # security and alert lines
```

## 2. Scope

**In:** the fast lane, the watch, TRG's hooks and `alert` trigger, SEC, and log watch. **Out** (v1.x or held): preemption, a reserved worker, images and OS packages, `schedule` lanes, the clock, CUR, CMP, running `security:scanner`, a relay, reading logs, cross-app correlation, a second tool example.

## 3. Build order

1. **Close v0.8:** V8-14 merged, scenarios green, tag `v0.8`. Port `core/e2e/src/x1-default-install.test.ts` and its snapshot from `v1x-wave1`; record the baseline at the tag.
2. **Spikes** DW-1, FL-1, LW-1 (§8).
3. **Port** (one agent, owner-merged): only the files below, read with `git show v1x-wave23:<path>`. Do **not** merge `v1x-wave23`: it carries the contracts of ACC, ASK, CHT, CUR, MAP and PRS, which stay v1.x.
4. **VS-0** (one agent, owner-merged): §4, with stubs and barrels.
5. **Wave B:** VS-1 to VS-5 in parallel, on non-overlapping paths (§5).
6. **Wave C:** VS-6; v0.8's wave D then covers this amendment.
7. **Rebase** `v1x-wave1`, `v1x-wave23`, `v1x-chat` in turn: drop the moved hunks and their `trg`/`sec` migrations (else tables are created twice), restore `schedules` in CUR's migration, fix `LATER_MIGRATIONS`, re-record X-1.

| Port from `v1x-wave23` (under `core/` unless `packs/`) | Change |
|---|---|
| `packages/webhooks/**` | Whole; VS-1 lifts the `app`/`lane` refusal in `config.ts` |
| `packages/script-monitor/**`, `packs/security/**` | Whole |
| `packages/spec/src/pack/addon.ts` and its test | `security` pack only |
| `packages/api/src/triggers.ts` | Without `CronSchema`, `DeploySchedules*`, `SCHEDULE*` |
| `packages/api/src/script-monitor.ts` | Whole |
| Hunks of `api/src/{steps,harness,raise,launch,deploy,events,export,store,pack}.ts` | `scan` rows and `RAISE_STEP_KINDS`; `AlertRaiseInputSchema`; `alert.raise`; `hooks` and `hook-secret`; `alert.received`; `TriggerStore` and `PagedKeys` interfaces; `loadAddOnPack` types |
| `packages/store/migrations/20261210000000000_trg.sql` | As `20261208000000000_trg.sql`, without `schedules` and `runs_form`'s `schedule` arm |
| `packages/store/migrations/20261220000000001_sec.sql` | As `20261208000000001_sec.sql`, unchanged |

**Write new** (no source on any branch): `store/src/triggers.ts` (Postgres `TriggerStore`), `store/src/pages.ts` (Postgres `PagedKeys`), `store/src/depwatch.ts` (Postgres `DepWatchStore`), `service/src/triggers/{hooks,alert,verify}.ts`, `packs/core/kit/scan.md` (the executor refuses `scan` without it), `packages/advisory-osv/**`, `forge-github/src/dependencies.ts` (`lockfiles`), `service/src/watch/**`, `service/src/egress/pm-config.ts`, `packs/kit/log-watch/**`, and the `log-triage` agent, skill and goldens. No `clock.ts`: the watch is a daily timer in `loop.ts`. VS-0 leaves the three store files, `advisory-osv` and `lockfiles` as fail-closed stubs (`core/.build/notes/VS-0.md`).

**Spike results** ([RESULTS](../../core/spikes/security/RESULTS.md)). DW-1 failed (the SBOM is not readable for ring 0, and its synchronous endpoint is retired): the watch reads the lockfiles itself with OSV-Scanner, pinned, in a sandbox with no model; its JSON is parsed as data; the watch's only egress is `api.osv.dev`, sent the public, non-private rows. FL-1 partial: only pnpm can exempt one exact version from a user-level file; for npm and uv there is no exception (the fix waits 7 days or a person installs it). Every user-level file can be overridden from inside the sandbox, so the post-install lockfile check is the control, for all three.

## 4. Contract deltas (VS-0)

**`packages/api`**
- `tracker.ts`: the existing `ADVISORY_SEVERITIES` gains `unknown`; no second export.
- `sre.ts`: `ADVISORY_ECOSYSTEMS` stays the one closed list; `ECOSYSTEM_NAMES` maps each to its OSV and purl names (`pip`↔`PyPI`↔`pypi`). `SreWakeupSchema`'s `security-update` gains `{package, version, advisory, aliases ≤ 10, fixed: version | null, malicious, source: 'forge'|'osv'}`; `alertNumber` and `ghsaId` become nullable (a `MAL-` record may have no GHSA); the new fields are optional so v0.8's rows still parse, and the watch always sets them. `fixed` is the lowest fixed version above the current one that a reviewed source names (a reviewed GHSA or the forge alert). Package and version match `^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$` *(ours)*. `depKey()` = `security-update:<ecosystem>:<sha256 hex of package@version>`, which the current `SreDedupKeySchema` accepts.
- `states.ts`: `START_CLASSES` gains `security`. `startClassOf` returns it for `alert` runs, `sre` runs of `critical`, `high` and `MAL-` items, and runs of accepted private items. It no longer returns `alert`, which stays for old rows and claims as `security`. `AutoMergeBlocker` gains `cooldown-exception` (with decision 76: a low-risk watch fix on a review-optional repo may still merge; the exception names only the advisory's fixed version, and npm and uv get none). `REFUSED_APP_TRIGGERS` drops `alert`.
- `triggers.ts`: `HookSourceConfig` gains `auth: 'hmac'|'token'` (token on alert sources only) and `caps {perRuleHour: 2, perHour: 6, perDay: 24}` *(ours)*. `LOG_WATCH_ALERT_FIELDS`: `app`, `rule`, `severity`, `count`, `window`, `alert_id`, all existing kinds; no `link`. `LogRulesSchema`: at most 10 rules, each `id`, `owner`, `dashboard` (https) and runbook text. `logRaiseKey(app, rule)`.
- `launch.ts`: `PAGE_KINDS` gains `alert.raise` and `security.fix`; to `ours`, either is `{kind, count}` only.
- `deploy.ts`: `depWatch? {hourUtc: 0–23, osv: boolean, privatePrefixes: string[]}`, default `{4, true, []}` *(ours)*; `hooks?`; the registry gains kind `hook-secret` (never a run's).
- `events.ts`: `depwatch.ran` (the digest's counts) and `cooldown.excepted {runs}`; text-free, `EXPORT_MAP` null.
- `actions.ts`: `DigestView.security? {advisories, medianHoursToPr | null, notWatched, notChecked, waiting}` (absent while the watch is off), `alerts?: AlertWeekCounts`. Hours run from first seen to pull request ready.
- `store.ts`: `NewRun.startClass` becomes required; `TriggerStore` and `DepWatchStore`, ports of their own (`PgStore.triggers`, `.depWatch`, `.pagedKeys`).

**`packages/seams`**
```ts
interface DepRow { ecosystem: AdvisoryEcosystem; name: string; version: string; publicRegistry: boolean }
// Forge gains: lockfiles(r, ref): Promise<LockfileRef[]>   (fixed name table, `LOCKFILE_TABLE`)
// No `dependencies(r)`: DW-1 failed, so no SBOM read (re-run DW-1 before adding one).
interface DependencyScanner { scan(files: LockfileText[]): Promise<{ rows: DepRow[]; rejected: number; unparsed: string[] }> }
//   OSV-Scanner, pinned, sandboxed, no model; throws AdvisoryUnavailable
interface AdvisoryHit { row: DepRow; id: string; aliases: string[]; severity: AdvisorySeverity;
  fixed: { version: string; reviewed: boolean }[]; malicious: boolean; published: Date } // no summary or reference
interface AdvisorySource { query(rows: DepRow[]): Promise<AdvisoryHit[]> }   // api.osv.dev; throws AdvisoryUnavailable
```
A stub throwing `unavailable` in `forge-github/src/forge.ts`; `FakeForge.lockfiles`, `FakeDependencyScanner`, `FakeAdvisorySource`, `contract/advisory.ts`.

**`packages/spec`**: `subset-table.ts` enforces `alert` in `apps.*.triggers` and adds `hooks` and `depWatch`; `schedule` stays refused. `dataBoundaries` names `api.osv.dev`.

**Migration `20261208000000002_defence.sql`**
- `runs`: drop and re-add `runs_start_class_check` with `security`; classes are written at insert, so `runs_meter_one_way` is unchanged. Drop and re-add `runs_auto_merge_blockers` with v0.8's 18 values plus `cooldown-exception`. Add `cooldown_version text NULL`.
- `work_items`: drop and re-add `work_items_person_plain` so a `security-update` event item may have `occurrences > 1`, a close reason and time, and `private` (`MAL-`). Add `dep_key` (security items only, one-way, unique per app over open items), `dep_first_seen_at`, `dep_published_at`.
- New `depwatch_runs (app, ran_at, packages, failed, not_watched text[], not_checked)`.

**VS-0 alone owns the shared files:** `api/**`, `seams/**`, `store/src/{queries,index}.ts`, the three migrations and `LATER_MIGRATIONS` (4 to 7), `subset-table.ts`, `service/src/context.ts`, `budget/start-class.ts`, the `Forge` stubs, and the root files (`.dependency-cruiser.cjs`, `tsconfig.json`, `pnpm-workspace.yaml`, `Dockerfile`, the licence gate, `OWNERS`).

## 5. Work packages

| ID | Owns | Builds | Acceptance |
|---|---|---|---|
| **VS-0** | §4's shared files | §4 | `tsc`; v0.8's migration tests and X-1 pass unchanged |
| **VS-1** Triggers | `webhooks/**`, `store/src/triggers.ts`, `service/src/triggers/**`, `spec/src/effective.ts`, `onboard/levels.ts` (`triggerAllowed`) | `POST /v1/hooks/<source>` only, 8 KiB cap *(ours)*, token checked before parsing; `rule` must be in `rules.yaml` at the protected commit; the caps; ledger keyed by `alert_id`, kept 7 days *(ours)*; one `tamper.signal` per source and hour; the alert insert with class `security` | E-TRG-b; inv-90, inv-92 |
| **VS-2** Pack | `packs/security/**`, `script-monitor/**`, `spec/src/pack/addon.ts`, `spec/src/resolve/lock.ts`, `store/src/pages.ts`, `packs/core/kit/scan.md` | `log-triage` | E-SEC-a; goldens: benign, unclear, suspected, injected `rules.yaml`; inv-91 |
| **VS-3** Fast lane | `store/src/{runs,briefs}.ts`, the run insert in `store/src/launch.ts`, `service/src/run/key-route.ts`, `service/src/egress/pm-config.ts`, `service/src/gates/**` | Class written at every insert (`insertRun`, `acceptBrief`, `acceptEventBrief`, launch); claim order; user-level package-manager files via `putFiles`; the exception; a post-install check that the lockfile resolves the named version; the blocker | inv-85, inv-86; a package-manager × exception table |
| **VS-4** Watch | `advisory-osv/**`, `forge-github/src/dependencies.ts`, `service/src/watch/**`, `service/src/events/{poll,fields}.ts`, `release/src/sre.ts`, `tracker-github/src/mapping.ts` | The daily job; dedupe and aliases (a forge alert joins the latest SBOM row, else keys by GHSA); `MAL-`; the per-app run cap | inv-87, inv-88, on recorded SBOM and OSV fixtures with hostile names, paths and summaries |
| **VS-5** Kit | `packs/kit/log-watch/**`, `packs/kit/compliance/sheet.md` | `SETUP.md` with token rotation, `rules.example.yaml`, one tool example; OSV in the sheet | `rules.yaml` lint |
| **VS-6** Wiring | `wiring.ts`, `loop.ts`, `apply.ts`, `launch-context.ts`, `run/executor.ts`, `credentials/**`, `ops/pages.ts`, `observe/digest*.ts`, `admin.ts`, the doors' digest fields, `e2e/**` | Watch timer; hooks route; no credential and model-only egress for `alert` runs; the `security.fix` publish hook; unfurling off; §6 | Every scenario, v0.1 to (cl); inv-89 |

**Package names**, never copied in v0.8, now travel shape-checked and quoted as data.

## 6. End-to-end scenarios

- **(ce)** The watch opens one `critical` item from fixed fields. Next day, the same finding and a GHSA alias from the forge poll each add an occurrence. Hostile summaries appear nowhere; names only quoted. An uncovered lockfile and a rejected row show "not watched"; a `privatePrefixes` package is never sent. With OSV down the digest shows "not checked" and no item closes.
- **(cf)** A `critical` run is claimed before an older `person-accepted` run; a `medium` one is not, and the app's fourth watch run that day waits. The sandbox files except exactly the reviewed version (asserted as config; one real test runs behind FL-1); a lockfile resolving another version fails the check. The pull request shows the version's publish time and `would auto-merge: no (cooldown-exception)`. The client gets one `security.fix` page, we get a count, and the digest shows hours from first seen.
- **(cg)** A `MAL-` record opens a private `critical` item with no exception and one page: "possible compromise: rotate CI secrets". The app's next run gets no test credentials and has the version denied in its config.
- **(ch)** A token-auth alert in the pilot tool's body starts one run with no credential and model-only egress. Benign: one digest count, no raise.
- **(cj)** A suspected attack gives one private raise and one `alert.raise` page to the client, linking the rule's `dashboard`. A second alert on the rule adds an occurrence and no page. Once accepted, the item is claimed first.
- **(ck)** No run starts for a wrong token (one `tamper.signal` that hour), a wrong `app`, an unknown or prose field, a rule missing from `rules.yaml`, a replayed `alert_id`, an oversized body or a `GET`. Past 2 per rule-hour, 6 per hour or 24 per day, alerts are counted "capped", with one notice per hour.
- **(cl)** With no hooks, pack pin or `security-update`, X-1 holds: v0.8's catalogue plus the fast lane and the watch, and no app is queried.

## 7. Exit check additions (after v0.8 §10)

8. Every scenario and invariant above is green.
9. **Ring 0, 7 days:** the watch runs daily on every ring-0 repo; each "not watched" lockfile is explained. A fixture repo pinned to a known-vulnerable version goes from item to `sre` pull request to human merge, timed from first seen. The exception is proven on a fixture registry with a fresh fixed release.
10. **Dry-run install:** log watch end to end on one app with the pilot's tool. A benign test alert gives one digest count; a forced suspected alert gives a private raise, a client page and a content-free count to us. One forged and one flooded source are drilled. E-SEC-a runs on a fixture storefront.
11. The owner checks that one real app's setup guide fits on one page.

## 8. Spikes (the owner, before the port)

| # | Question | If "no" |
|---|---|---|
| DW-1 | Does the dependency-graph SBOM cover ring 0's lockfiles, private repos and transitive versions, and mark public-registry rows? | OSV-Scanner, pinned, in a sandbox with no model and egress to `api.osv.dev` only; JSON parsed as data |
| FL-1 | pnpm, npm, uv: can user-level files exclude one version (or only a package) from the release age; do `.npmrc`, `pnpm-workspace.yaml`, `[tool.uv]` or CLI flags override them; can one version be denied? | No exception for that ecosystem: the fix waits 7 days or a person installs it. The post-install check runs regardless |
| LW-1 | Can the pilot's tool send the Bearer header, the field body and an `alert_id` unique per firing? | A per-monitor ID is joined with the firing time in the template; no header: a relay (call 1) |

**Results, 2026-12-01** ([RESULTS](../../core/spikes/security/RESULTS.md)). **DW-1: no.** The SBOM endpoint answers 404 on ring 0 and its synchronous form is retired; the fallback holds (re-run once an admin enables the dependency graph). **FL-1: partial.** pnpm exempts one exact version (`minimum-release-age-exclude`); npm and uv exempt only a whole package, so they get no exception. A project file, flag, environment variable or lockfile overrides every user-level file, so the post-install check (every locked version at least 7 days old, or exactly `cooldown_version`) is the control, and (cf) asserts that it rejects overridden config. **LW-1: waiting** for a client's tool (decision 77).

## 9. Owner calls

| # | Call | Recommendation |
|---|---|---|
| 1 | Tools that cannot sign | Token auth, TRG-2 amended for alert sources; else a client-owned relay |
| 2 | Where the watch reads dependencies | Dependency graph plus OSV; OSV-Scanner if DW-1 fails |
| 3 | Watch on by default | Yes where `security-update` is merged; public-registry rows only; `depWatch.osv: false` to refuse the host |
| 4 | What pages `security.fix` and takes the fast lane | `critical`, `high`, `MAL-` |
| 5 | Log-watch page frequency | Once per open item |
| 6 | `security:scanner` | Inert until `schedule` lanes have a named need |
| 7 | Malicious-package reports | `critical`, private, paged, no fixed version |
| 8 | Every watch-opened pull request carries `cooldown-exception` in v0.8? | **Decided (76):** low-risk watch fixes may auto-merge on review-optional repos; the exception allows only the advisory's named fixed version |
| 9 | The pilot's monitoring tool | **Decided (77):** none yet; generic alert input; connectors on demand per client. LW-1 waits for a client's tool |
| 10 | Defaults *(ours)* | **Decided (78): kept.** 2 alerts per rule-hour, 6 per hour, 24 per day; 3 watch runs per app-day; 7-day ledger; 10 rules |

## 10. Review changes

| Finding | Fix |
|---|---|
| A1 Blocker: any `rule` makes a private raise | `rule` must be in `rules.yaml` (≤ 10) at the protected commit; per-rule cap |
| A2 Spend unbounded | `perDay: 24`; the rest counted |
| A3 Attacker-controlled `link` | Removed; the rule's `dashboard` comes from the person-merged `rules.yaml` |
| A4 Pages leak private items to us | `ours` gets `{kind, count}`; unfurling off; exit 10 |
| A5 Exception trusts the newest release | One version: the lowest reviewed fix above current; `MAL-` checked on it; publish time in the pull request |
| A6 "Used the exception" unreliable | Blocker whenever `cooldown_version` is written; call 8 |
| A7 Fast-lane volume | `critical`, `high`, `MAL-` only; 3 watch runs per app-day; "waiting" in the digest |
| A8 `MAL-` installs malware | Private; no test credentials and the version denied for the app's runs; rotate page |
| A9 Full SBOM to OSV | Public-registry rows, `privatePrefixes`; OSV in the sheet and `dataBoundaries` |
| A10 Ingress unspecified | POST only, 8 KiB, token before parsing, `tamper.signal` per source-hour, 7-day ledger, rotation in `SETUP.md` |
| A11 Hostile strings | Rejected rows counted "not watched"; paths from the fixed table; names quoted |
| A12 Alert-run egress | Model only |
| A13 Three tools | The pilot's only (call 9) |
| B1 Reused unbuilt code | §3 splits port from write-new; refusals lifted by named owners; `loop.ts` timer, no clock |
| B2 Migration incomplete | `person_plain` relaxed; blocker list; first-seen and published times |
| B3 Name collisions | Existing lists and `SreWakeupSchema` extended; one name map; `depKey()`; `security` vs `alert` stated |
| B4 Claim order | Class written at VS-3's four insert sites; one-way trigger untouched |
| B5 Ownership gaps | VS-0's shared-file list; every named file in §5; inv-89 to VS-6 |
| B6 Digest short | `notChecked`, `waiting`, `alerts?`, `published`; hours from first seen |
| B7 Forge alerts lack the key | Join the latest SBOM row, else key by GHSA |
| B8 No ref | `dependencies(r)` |
| B9 Cooldown unenforced | User-level files via `putFiles`; post-install check; FL-1 tests precedence |
| B10 Letters collide | (ce) on, skipping (ci); (cf) asserts config |
| B11 Token vs TRG-2 | TRG-2 amended; LW-1 checks per-firing `alert_id` |
| B12 Port details | Rebase drops copies; no `schedules`; after `…003`; X-1 ported |
| B13 Exit 9 | Timed from first seen; exception on a fixture registry |
