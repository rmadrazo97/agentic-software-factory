# v0.8 amendment: agentic defence

> **Status: v0, 2026-12-01, for [decision 74](../decisions/README.md).** It amends the [v0.8 plan](plan-v0.8.md) and moves parts of two modules out of the [v1.x plan](plan-v1.x.md). It rewrites neither. Design: [security, Agentic defence](../security/README.md#agentic-defence). Other sources: decisions 50, 59, 62, 68 and 70 to 73; `core/.build/notes/V1x-contracts-design.md`, `V1x-0.md` and `V1x-23.md`. Its own choices are marked *(ours)*.
>
> **It supersedes** these items in v0.8 §2's "Out" column: `alert`, the security pack, the script monitor and the private-raise page. It also supersedes v0.8's call 3, and TRG's alert half and SEC in v1.x.
>
> **Numbering.** v0.8 ends at inv-84, scenario (cb) and migrations `20261207…`; v1.x uses module prefixes. So this plan uses inv-85 to inv-92, scenarios (cc) to (ci) and migrations `20261208…`. The moved TRG and SEC migrations are renamed `20261208…`, so v1.x's `ask`, `cht` and `map` files still sort after them.
>
> **Thin rule.** Reuse what v1.x built; new code only for the fast lane, the watch, token auth and `link`. Tests use fakes; real tools wait for the spikes and wave D.

## 1. Goal and "you can now"

**Goal.** A known-vulnerable dependency becomes a fix pull request, ready for review, within a day of the advisory, with nobody noticing it first. A production alert reaches a person with a verdict, and no agent reads raw logs.

```
factory-admin depwatch --app shop   # the daily job, now: items opened, occurrences, not watched
factory digest                      # security line: advisories, hours to PR; alerts, benign, raised, capped
```

## 2. Scope

| In | Out (stays v1.x or held) |
|---|---|
| Fast lane; the watch | Preemption; a reserved worker; container images and OS packages |
| TRG: inbound hooks and the `alert` trigger; the clock tick for the watch | `schedule` lanes, `DeployConfig.schedules`, CUR, CMP scans |
| SEC: `packs/security`, the script monitor, `alert.raise`, the digest line | Running `security:scanner` (it needs a `schedule` lane) |
| Log watch: field set, token auth, `link`, `log-triage`, the setup guide | A relay; reading logs; correlation across apps |

## 3. What moves from v1.x

| Piece | From | Change in v0.8 |
|---|---|---|
| `packages/webhooks/**`, `service/src/triggers/{alert,hooks,verify}.ts` | `v1x-wave1` (TRG) | Adds `auth: token` and the `link` kind |
| `triggers/clock.ts` | TRG | Ticks only the watch; it fires no lane |
| `api/src/triggers.ts`, `TriggerStore`, `scan` step (alert variant), `alert.received`, `AlertWeekCounts` | `V1x-0` §2 | Unchanged |
| `packs/security/**`, `packages/script-monitor/**`, `spec/src/pack/addon.ts` (`security` only), `api/src/script-monitor.ts`, `PagedKeys` | `v1x-wave23` (SEC, D5) | Adds the `log-triage` agent, skill and goldens |
| Migrations `trg`, `sec` | `20261210…0`, `20261220…1` | Renamed `20261208…0`, `…1`; content unchanged |

## 4. Contract deltas (wave A2, one agent, owner-merged)

**`packages/api`**
- `states.ts`: `START_CLASSES` gains `security`; `AutoMergeBlocker` gains `cooldown-exception`; `ECOSYSTEMS` (closed list); `ADVISORY_SEVERITIES = ['critical','high','medium','low','unknown']`.
- `steps.ts`: the `security-update` wake-up gains `{ecosystem, package, version, advisory, aliases ≤ 10, fixed ≤ 10, source: 'forge'|'osv'}`; `alertNumber` becomes optional. Package and version follow `^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$` *(ours)*.
- `triggers.ts`: `ALERT_FIELD_KINDS` gains `link`; `HookSourceConfig` gains `auth?: 'hmac'|'token'` and `linkHosts?`; `LOG_WATCH_ALERT_FIELDS`; `logRaiseKey(app, rule)`.
- `launch.ts`: `PAGE_KINDS` gains `security.fix` (the sixth).
- `deploy.ts`: `depWatch? {hourUtc: 0–23, osv: boolean}`, default `{4, true}` *(ours)*.
- `events.ts`: `depwatch.ran {apps, packages, opened, occurrences, notWatched, failed}` and `cooldown.excepted {versions}`, both text-free; `EXPORT_MAP` is null for both.
- `actions.ts`: `DigestView.security {advisories, medianHoursToPr | null, notWatched}`.

**`packages/seams`**
```ts
interface DepRow { ecosystem: Ecosystem; name: string; version: string }
// Forge gains: dependencies(r, ref): Promise<DepRow[]>        (dependency-graph SBOM)
//              lockfiles(r, ref): Promise<{ path: string; ecosystem: Ecosystem }[]>  (fixed name table)
interface AdvisoryHit { row: DepRow; id: string; aliases: string[]; severity: AdvisorySeverity;
  fixed: string[]; malicious: boolean }                         // never a summary or reference
interface AdvisorySource { query(rows: DepRow[]): Promise<AdvisoryHit[]> }   // throws 'unavailable'
```
`contract/advisory.ts` runs on `FakeAdvisorySource`; `FakeForge` gains `dependencies` and `lockfiles`.

**`packages/spec`**: `subset-table.ts` moves `alert` in `apps.*.triggers` from refused to enforced. `schedule` stays refused.

**Migration `20261208000000002_defence.sql`**: the `runs.start_class` CHECK gains `security`; `work_items` gains `dep_key text NULL`, with a unique index over open items; new table `depwatch_runs (app, ran_at, packages, failed, not_watched text[])`.

## 5. Work packages

| ID | Owns | Builds | Acceptance |
|---|---|---|---|
| **VS-0** Contracts | `api/**`, `seams/**`, `subset-table.ts`, the three migrations | §4; the TRG and SEC contract parts taken from the v1.x branches | `tsc`; the v1.x migration tests still pass; X-1 snapshots re-recorded once, in this pull request |
| **VS-1** Triggers | `packages/webhooks/**`, `service/src/triggers/**` | §3; token auth; `link`; `app` must equal the source's app | E-TRG-b; inv-90, inv-92 |
| **VS-2** Pack | `packs/security/**`, `packages/script-monitor/**`, `spec/src/pack/addon.ts` | §3; `log-triage` | E-SEC-a; goldens for benign, unclear, suspected, an injected `rules.yaml`, and a rule missing from the file; inv-91 |
| **VS-3** Fast lane | `store/src/runs.ts`, `service/src/egress/pm-config.ts` (new), `service/src/gates/**` | Claim order; the per-ecosystem release-age config [S-351] and its exception; the blocker | inv-85, inv-86; a package-manager × exception table |
| **VS-4** Watch | `packages/advisory-osv/**` (new), `forge-github/src/{dependencies,lockfiles}.ts`, `service/src/watch/**` (new), `service/src/events/fields.ts` | The daily job, dedupe, aliases, `MAL-` | inv-87, inv-88, on recorded SBOM and OSV fixtures with hostile names and summaries |
| **VS-5** Kit | `packs/kit/log-watch/**` | `SETUP.md`, `rules.example.yaml`, three tool examples | `rules.yaml` lint |
| **VS-6** Wiring | `wiring.ts`, `ops/pages.ts`, `observe/digest*.ts`, `admin.ts` (`depwatch`), the doors' digest fields, `e2e/**` | Everything switched on; §6 | Every scenario from v0.1 to (ci) is green |

**Waves.** A2 (VS-0, owner-merged), B2 (VS-1 to VS-5 in parallel), C2 (VS-6). A2 starts after V8-14 merges (both own `wiring.ts`); v0.8's wave D then covers this amendment.

## 6. End-to-end scenarios

- **(cc)** The watch opens one item from fixed fields. The next day, the same finding and a GHSA alias from the forge poll each add an occurrence. A hostile package summary appears nowhere. An uncovered lockfile is listed. With OSV down the digest shows "not checked" and no item closes.
- **(cd)** A security run is claimed before an older `person-accepted` run. The sandbox config excepts exactly the named version, and a second package inside the cooldown fails to install. The pull request reports `would auto-merge: no (cooldown-exception)`. One `security.fix` page goes out, and the digest shows the hours to PR.
- **(ce)** A `MAL-` record opens a `critical` item with no exception, and one page goes out.
- **(cf)** A token-auth, Datadog-shaped alert starts one run with no credential and no `link` in its input. The verdict is benign: one digest count and no raise.
- **(cg)** A suspected attack gives one private raise and one `alert.raise` page with the link. A second alert on the same rule adds an occurrence and sends no page. Once accepted, the item is claimed first.
- **(ch)** None of these starts a run: a wrong token, a wrong `app`, a prose field, a link on an unlisted host, or a replayed `alert_id`. Fifty valid alerts in an hour start `perHour` runs; the rest are counted as "capped", with one notice.
- **(ci)** With no hooks and no pack, the served catalogue equals v0.8's plus the fast lane and the watch. An app without `security-update` is never queried.

## 7. Exit check additions (after v0.8 §10)

8. Every scenario and invariant above is green.
9. **Ring 0, 7 days:** the watch runs daily on every ring-0 repo. Each "not watched" lockfile is explained. A fixture repo pinned to a known-vulnerable version goes from item to `sre` pull request to human merge, and the advisory-to-PR hours are recorded.
10. **Dry-run install:** log watch runs end to end on one app with one of the three tools. A benign test alert gives one digest count; a forced suspected alert gives a private raise and a page to both destinations. One forged source and one flooded source are drilled. E-SEC-a runs on a fixture storefront.
11. The owner checks that the setup guide, filled in for one real app, fits on one page.

## 8. Spikes (the owner, before VS-0)

| # | Question | If "no" |
|---|---|---|
| DW-1 | Does the dependency-graph SBOM cover ring 0's lockfiles, private repos and transitive versions included? | OSV-Scanner, pinned, in a sandbox with no model and egress to `api.osv.dev` only; its JSON is parsed as data |
| FL-1 | Do ring 0's package managers (pnpm, npm, uv) honour a per-package release-age exclusion? | That ecosystem gets no exception: the fix waits 7 days, or a person installs it |
| LW-1 | Can Datadog, Grafana and CloudWatch each send the Bearer header, the field body and a unique `alert_id`? | That tool needs a relay (call 1) |

## 9. Owner calls

| # | Call | Recommendation |
|---|---|---|
| 1 | Tools that cannot sign | Token auth. The alternative is a client-owned relay that signs with the existing scheme: no service change, but one more thing to run |
| 2 | Where the watch reads dependencies | The dependency graph plus OSV; OSV-Scanner if DW-1 fails |
| 3 | Watch on by default | Yes, wherever `security-update` is merged. `depWatch.osv: false` for a client that refuses the host |
| 4 | Which advisories send `security.fix` pages | `critical` and `high` |
| 5 | Log-watch page frequency | Once per open item |
| 6 | `security:scanner` | Inert until `schedule` lanes have a named need |
| 7 | Malicious-package reports | `critical`, paged, no fixed version |
