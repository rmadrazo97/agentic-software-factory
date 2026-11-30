# v0.8 Launch-ready build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) and the [v0.2](plan-v0.2.md) to [v0.7](plan-v0.7.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [onboarding](../onboarding/README.md), [delivery](../delivery/README.md), [value](../value/README.md), [operator model](../operator-model/README.md), [compliance](../compliance/README.md), [signals](../signals/README.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [cost](../cost/README.md), [agents](../agents/README.md), [business](../business/README.md) and decisions 16, 36 to 38, 49 to 52, 56, C1 to C5 and K1. Its own choices are marked *(ours)*; see §13.
>
> **Numbering (provisional).** Checked against the v0.7 plan as it reads on 2026-11-30: its migrations are `20261206…`, its invariants end at 69 and its scenarios at (bq). So this plan's migration prefix (`20261207…`), invariants (70 on) and scenarios ((br) on) stand; V8-0 renumbers them if v0.7 moves.
>
> **Build limit.** No test touches a cloud account, a real tracker, Langfuse or a model. Code is proven on fakes and contract suites. The real account is spike S8 and wave D.
>
> **Thin rule.** Only what the first paid pilot needs (vision §8, step 2). The rest waits for a named need (§2).

## 1. Goal and "you can now"

**Goal.** The factory installs on one KVM host in a client's cloud account, on the client's GitHub organisation, Langfuse and model key. Items live in the client's tracker. A team with levels uses it. The client sees one heartbeat and gets a value verdict, and can stop, keep or leave without us. Proposed decision 56 ends.

```
deploy/install.sh --config deploy.yaml     # image by digest, Compose, dump, restore check, hook
factory onboard https://github.com/acme/shop --name shop     # history, level, baseline, HANDOVER.md
factory digest                              # heartbeat: up to 8 numbers, each with its count
factory replay --runner next                # table only; publishes nothing
factory kill --app shop                     # the app level of the kill switch
```

## 2. Scope

| In v0.8 | Out (v1.x, on this named need) |
|---|---|
| Install kit: the image by digest in the client's registry, Compose, `DeployConfig`, the checklist | `k8s`, Line B, a host in our account (C2) |
| Credential registry; `apps.*.credentials` enforced | OpenBao, SPIRE: a password that must enter a sandbox |
| Nightly encrypted dump, tested restore, health endpoint, four pages, kill at run, app and factory | Managed Postgres; a Langfuse alert |
| Tracker door: one seam, the GitHub Issues adapter *(call 1)* | Linear, Jira, support-tool intake: a pilot that uses one |
| The release step, as a client-owned CI template | Deploy events in the service; webhooks |
| Heartbeat numbers 1 to 8, the baseline series, the miss line, the no-owner rule | Per-lane breakdowns beyond delivery's rule |
| Value: criteria, baseline, the note with its three words | The contrast app; the sales tally (by hand) |
| Onboarding steps 3 and 5, levels 3 and 4, `dataBoundaries`, `ceilings.models`, `HANDOVER.md` | `readers`, `path`, `environment`, cross-app changes: a pilot with two coupled apps *(call 5)* |
| `levels.*` from host teams; several people; opaque IDs everywhere; forget-on-request | The full chat door, Teams, external agents (decision 52) |
| The `sre` agent on three polled triggers *(call 3)* | `alert`, `schedule`, the security pack, script monitor |
| `replay` with the held-out grader and cost's two columns | Scheduled replay; a second harness |
| Rings: stable channel, promotion script, `patch.stale`, fleet list | A canary ring; a central bot |
| Operator access record; the compliance kit; Node 24 | SOC 2; snippet scan; Presidio; `ask`, curator, shadowing, `core:new-product`, campaigns |

## 3. How each part works

### 3.1 Install and operations

- **`core/deploy/`** holds `install.sh`, `compose.yaml` (v0.6's, image by digest), `deploy.example.yaml` and the hook. The script is idempotent and refuses a host with no KVM.
- **The client's own accounts** (C1): its GitHub App, Langfuse project and model key. The service binds a private address; people reach it over the client's network. No public listener *(ours)*.
- **Credential registry.** `DeployConfig.credentials[]`: `{name, file, host, methods, pathPrefixes, header, owner, rotatesOn, production: false}`. Values stay in 0600 files or Compose secrets. v0.7's `modelKey.file` becomes the entry `model`. A run gets only the names in `Policy.apps.<app>.credentials`; the accept screen lists them. `production: true` fails start (decision 7).
- **Dump.** Nightly `pg_dump`, encrypted with `age` before it leaves the host, sent through the `DumpStore` seam to storage the client names. The client's vault holds the key.
- **Restore gate.** `factory-admin restore --check` restores the latest dump into a scratch Postgres and compares row counts. Until one check has passed, no lane but `session` starts: `install-incomplete`.
- **Health.** `GET /healthz`, fixed fields: version, image digest, isolation, export backlog, last dump and restore-check ages, host-update and image ages, last offered release.
- **Pages.** The three `ERROR` cases, the private raise and `patch.stale` go to two destinations: ours and the client's contact.
- **Kill switch.** `kill --app <name>` joins run and factory: it blocks the app's claims, stops its proxies and destroys its sandboxes.
- **Operator access.** A `pam_exec` script posts session open and close to a Unix socket; the service writes `operator.access {kind, at}` and the digest lists it. The grant itself is the cloud's own feature (spike OP-1). The cloud audit log is the record.

### 3.2 The tracker door

- **The tracker is the source** for an item's existence, title, text, author and completion. The service keeps the key, the tracker ID, the app and its queue state: no title, no text. Approved briefs stay in the run log.
- **`request` at any door** creates the tracker item. An item created in the tracker is found by a poll of one label *(ours: `factory`)*.
- **The gate** (signals 1). An author who holds no level makes a non-member item: triage only, until a member accepts the brief; its fix never auto-merges.
- **Two views.** `ItemFacts` (key, status, times) is all a run or a digest gets. Only the tool-less triage step calls `rawText` (signals 2).
- **Statuses.** Merge sets "Merged"; the service never closes an item. Completion, cancellation and reopening are read back with their times.
- **Ring 0 migration.** `factory-admin tracker export` creates one issue per open item and writes the mapping. Text columns are dropped by the second migration (§6).

### 3.3 The release step

Not service code: `kit/ci/release-mark.{yml,mjs}`, which a person commits under `.github/**`. On a production deploy it reads the keys in the deployed commits under the app's root, comments "released in `<app>@<version>`" and completes the item. A revert or an older version comments "rolled back" and reopens it. Its token is the job's own, behind the protected environment.

### 3.4 Heartbeat, value and the no-owner rule

- **One script, `packages/heartbeat`**: pure functions over run rows, forge facts and `ItemFacts`. No store, no model, no network.
- **Week mode** fills the digest block. v0.4's PoC inputs go: completion is item status, so 1 and 2 read "no release data" where no release step runs. Number 3 adds reopened items. Numbers 4 and 7 need three reviewers. Small counts follow delivery's rule.
- **Review minutes** (number 7): forge review events in sessions, labelled "a floor" (cost spike 2). The miss line is delivery's.
- **Series mode** runs over any range of weeks. At onboarding the service opens one pull request with `.factory/value/criteria.md` and `baseline.csv`; at weeks 12 and 24, then every 12, one with `week-NN.md`. No run takes part.
- **The judgement** is value §3's fixed rule and table, unchanged. An edit to the first three criteria lines voids the verdict. The model's package is spike VA-1 *(call 6)*.
- **The client can rerun it** in its own CI: `kit/ci/value-rerun.yml`.
- **No owner, no auto-merge.** If no person named for `.factory/**` in `CODEOWNERS` has merged a pull request or accepted a brief for 8 weeks, every merge decision is approve-merge.

### 3.5 Onboarding, levels and people

- **`core:onboard` gains** step 3 (history aggregates by fixed tools), the history secret scan, step 5 (context drafts) and `HANDOVER.md` with the four exit checks.
- **Levels 3 and 4** are onboarding §4's fixed checks. The service proposes `Policy.apps.<name>.triggers`; a person merging it is the gate.
- **`dataBoundaries.deny`** paths are never checked out; `history` is `none` or `aggregates` (`full` stays refused); `ceilings.models` bounds tiers.
- **People.** `levels.{ship,build,propose}` map host teams; an unknown person is a non-member. v0.7's `levels` refusal ends. Every stored actor becomes an opaque ID (v0.4, call 4); `factory-admin forget <id>` drops the link row.
- **Doors.** CLI and MCP serve every level-holder through the forge login. Slack stays one pinned workspace and user, plus the two page destinations *(call 4)*.

### 3.6 `sre`, replay and rings

- **`sre`.** One poller reads three fixed event kinds from the forge: a red check on the protected branch, an update-bot pull request, a security advisory. The service opens the item from fixed fields, with no free text (decision 50), if the app's `triggers` list the kind.
- **Replay.** `replay --runner next` (Ship level). The set is fixed first. Each item runs three times per runner from the stored brief, with no work item, no `raise`, no branch. The grader adds the merged test files in a fresh sandbox with `egress: none`. The worst-case cost prints first; replays wait behind live work.
- **Rings.** `kit/update-bot/` is a config for the client's own bot: it follows the `stable` tag of the pack and the image. `scripts/promote.sh` moves `stable` and writes ring 0's page and failed-run counts into the release notes. `ops/fleet.yaml` is the fleet list.

### 3.7 The compliance kit

`kit/compliance/` holds the sheet and the two cover-page templates; `kit/ci/licence-check.yml` runs ScanCode. No service code. `validate` ignores the sheet (spike CS-1). Nothing is used before counsel has read it (K1).

## 4. Changes per package

Paths under `core/`, except `packs/core`, `kit/` and `ops/` (repo root).

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `service/src/context.ts`, `store/migrations` | §5, §6 |
| `packages/tracker-github` (new) | `src/{tracker,mapping,poll,index}.ts`; `test/fake-issues-server.ts` |
| `packages/heartbeat` (new) | `src/{week,series,judge,simulate,render,review-minutes}.ts`; `test/fixtures/*.csv` |
| `packages/service/src` | New `items/**`, `events/**`, `people/**`, `credentials/**`, `replay/**`, `value/**`, `ops/{dump,restore,health,pages,access}.ts`; changes in `gates/**`, `digest/**`, `onboard/**`, `control/**`, `wiring.ts` |
| `packages/spec/src` | `subset-table.ts`: `levels`, `apps.*.{triggers,credentials}`, `dataBoundaries`, `ceilings.models`, `runners.next`, the `sre` agent, refused → enforced |
| `deploy/**`, `Dockerfile` (Node 24), `scripts/promote.sh` | 3.1, 3.6 |
| `packs/core`; `kit/**`; `ops/fleet.yaml` | `agents/sre.md`, onboard scripts and templates; 3.3, 3.6, 3.7 |

## 5. Contract deltas (wave A, one agent, applied first)

**`packages/seams/src/`**
```ts
interface ItemFacts { key: string; trackerId: string; status: 'open' | 'merged' | 'completed' | 'cancelled';
  completedAt: Date | null; reopenedAt: Date[]; author: 'member' | 'non-member' | 'service' }   // no text
interface Tracker {
  create(i: { app: string; title: string; body: string; service?: EventFields }): Promise<ItemFacts>;
  facts(keys: string[]): Promise<ItemFacts[]>;
  changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }>;
  rawText(key: string): Promise<{ title: string; body: string }>;      // triage only
  setMerged(key: string, prUrl: string): Promise<void>;                // never completes
  authorOf(key: string): Promise<{ forgeId: number | null }> }
interface DumpStore { put(name: string, data: Readable): Promise<void>; latest(): Promise<{ name: string; at: Date } | null>;
                      get(name: string): Promise<Readable> }
// Forge gains: teams(org), codeowners(repo, ref), reviewEvents(pr), events(repo, since), advisories(repo)
```
- `contract/tracker.ts` (new): `trackerContract`, run on `FakeTracker` and on `tracker-github` against its fake server.
- `contract/small.ts`: `dumpStoreContract`. `fakes/`: `FakeTracker`, `FakeDumpStore`.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `LEVELS`; `EVENT_KINDS = ['ci-failure','dependency-update','security-update']`; `RUN_TRIGGERS` gains them and `replay`; `LANES` gains `maintenance`; `KILL_SCOPES = ['run','app','factory']`; reasons `install-incomplete`, `no-owner`; `VERDICTS` |
| `config.ts` | `EffectivePolicy.{levels, apps, dataBoundaries}`; `ceilings.models`; `DeployConfig.{credentials, dump, pages: [ours, client], tracker, listen, channel}` |
| `actions.ts` | New `replay {runner}` → `ReplayTable`; `kill` gains `app`; `request` returns the tracker key; `DigestView.heartbeat` to eight rows, `miss?`, `noOwner?`, `operatorSessions`, `valueNote?` |
| `events.ts` | `operator.access`, `patch.stale`, `item.gated`, `event.item_opened`, `value.note`, `owner.absent`, `install.restore_checked`, `page.sent` |
| `ids.ts`, `store.ts` | Keys from the adapter (`ASF-n` still parses); `itemRef`, `putItemRef`, `trackerCursor`, `replaySet`, `ownerActivity`, `forgetPerson` |

`ServiceContext` gains `tracker`, `dumpStore`, `people`, `heartbeat`.

## 6. Data model

Two forward-only migrations; prefixes are provisional.
```
20261207000000000_launch.sql
  item_refs:     key PK, tracker_id, app, requester uuid NULL, gated boolean, event_kind NULL, created_at
  tracker_cursor, replay_sets (id, runner, items jsonb, fixed_at), replay_results (set_id, item, runner, n, passed, usd)
  ops_state:     restore_checked_at, last_dump_at, last_offered_release, offered_at
  runs:          trigger CHECK widened; replay_set_id NULL
  run_log, run_steps: actor columns rewritten to person_ids.opaque_id
20261207000000001_items_out.sql         -- V8-14, after the export
  work_items:    title, request text and login dropped; a trigger refuses text on INSERT
```

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.7 §7 and are provisional.

| # | Invariant | Test |
|---|---|---|
| 70 | **Items live in the tracker.** The service stores no item title or text beyond the approved brief (decision 56's end) | Schema test: no text column on `item_refs` or `work_items`. E (br) |
| 71 | An item no level-holder created starts only triage, on any trigger, and its fix never auto-merges (signals 1) | Table: author × trigger × path. Unknown author fails closed. E (bs) |
| 72 | A run reads the approved brief, never raw item text (signals 2) | Type test: only `triage` imports `rawText`. A canary in an issue body is in no step input, tar or span |
| 73 | The service stamps the key and never completes an item (signals 3) | `trackerContract`; `Refs:` only, never a closing keyword. E (br), (bt) |
| 74 | The heartbeat has at most eight numbers, each with its count, the same rule on both sides, and no per-person row (delivery) | Property test on random weeks. Under three reviewers 4 and 7 are absent. Schema: no person key |
| 75 | With no active owner of `.factory/**`, nothing auto-merges (delivery 1) | Fake clock on both sides of 8 weeks; an empty `CODEOWNERS`. E (by) |
| 76 | No run computes, writes or merges a value file; the three words follow the table | Synthetic series with a known change: all three words. E (ca) |
| 77 | An app starts only the triggers a person merged; denied paths never reach a sandbox; a secret in history blocks the onboarding pull request | Level fixtures 1 to 4. A tar of the checkout holds no denied path. E (bu) |
| 78 | A person acts at their level from host teams; missing data means non-member | Table: team × action. Forge down → refused. E (bv) |
| 79 | A run gets only the credentials listed for its app, each bound to host, method and path; none is a production credential (identity 5, decision 7) | `proxyContract` with two apps and two canaries. An unregistered name fails apply |
| 80 | A replay publishes nothing, has no `raise`, waits behind live work and is graded only by the service with held-out tests (agents 3, 4) | `FakeForge` records zero writes. E (bx) |
| 81 | An event item is built from fixed fields only (decision 50) | Hostile text in a check name, branch and advisory title: none reaches the item body or a brief. E (bw) |
| 82 | No dump leaves the host in clear, and no lane but `session` starts before a restore check passes (runtime) | `FakeDumpStore` receives only `age` headers. E (bz) |
| 83 | Kill works at run, app and factory; a page is sent only after the service has stopped the run, and to both destinations | An app kill leaves the other app's step alive. One destination down: the other still gets it |
| 84 | Every host session the hook sees is recorded; nothing of ours reaches two clients (operator 1, 3) | Structural: `DeployConfig` holds one organisation and no central endpoint. E (cb) |

## 8. Work packages

| ID | Owns | Builds | Acceptance |
|---|---|---|---|
| **V8-0** Contracts | `api/**`, `seams/**`, `service/src/context.ts`, first migration, scaffolds | §5, §6, the fakes | `tsc`, gates. Human-merged |
| **V8-1** Store | `packages/store/src/**` | §5's queries; the opaque-ID rewrite | The migration applies over a v0.7 database; `forgetPerson` leaves log rows |
| **V8-2** Spec | `packages/spec/src/**` | The subset moves of §4 | A pack cannot widen `levels`, `triggers` or `credentials` |
| **V8-3** Tracker adapter | `packages/tracker-github/**` | 3.2 on the fake server | `trackerContract`; inv-73 |
| **V8-4** Items and events | `service/src/{items,events}/**` | The gate, the poll, `sre`'s three kinds, the export | inv-70 to inv-72, inv-81 |
| **V8-5** Heartbeat | `packages/heartbeat/**` | 3.4's script, all modes | inv-74; inv-76's table; a hand-counted fixture week |
| **V8-6** Value and digest | `service/src/{value,digest,gates}/**` | The value pull requests, the block, the miss line, the no-owner rule | inv-75, inv-76 |
| **V8-7** Onboarding | `service/src/onboard/**`, `packs/core/**` | 3.5's steps, levels, `sre` card | inv-77; a red baseline still onboards |
| **V8-8** People | `service/src/people/**` | Levels from teams, the listener rule | inv-78 |
| **V8-9** Credentials and control | `service/src/{credentials,control}/**`, `packages/proxy/**` | The registry, app kill | inv-79, inv-83's kill half; inv-62 still green |
| **V8-10** Replay | `service/src/replay/**` | Set, runs, grader, table | inv-80; the 80% rule queues it |
| **V8-11** Operations | `service/src/ops/**`, `deploy/**`, `Dockerfile` | Dump, restore, health, pages, hook, Node 24 | inv-82 to inv-84; the Compose structural test of inv-57 |
| **V8-12** Kit | `kit/**`, `scripts/promote.sh`, `ops/**` | 3.3, 3.6's rings, 3.7 | `release-mark.mjs` on `FakeTracker`; `actionlint`; every action pinned |
| **V8-13** Doors | `cli`, `mcp`, `slack` | `replay`, `kill --app`, the new digest fields | One catalogue; no output names a person |
| **V8-14** Wiring, e2e, removal | `service/src/wiring.ts`, `e2e/**`, second migration, `README.md` | §9; the export; decision 56's end | Every scenario, v0.1 to v0.8, green |

| Wave | Who | Rule |
|---|---|---|
| S8 | The owner, by hand (§12) | Results in `core/spikes/s8/RESULTS.md` before V8-0 |
| A | V8-0 | Merged by the owner before wave B |
| B | V8-1 to V8-13, in parallel | `tracker-github` and `heartbeat` import only `seams` and `api` |
| C | V8-14 | Fixes go back to the owning package |
| D | The owner: the dry-run install and drills (§10) | Closes v0.8 |

## 9. End-to-end scenarios

After v0.7's, on `FakeTracker`, `FakeForge`, `FakeSandbox`, `NodeProxy` and real Postgres:
- **(br)** A request creates a tracker item; after merge it reads "Merged" and is open. `release-mark` completes it; heartbeat 1 counts it.
- **(bs)** A bot-created item with an instruction in its body: triage only. A member accepts; the `docs/**` fix is not auto-merged.
- **(bt)** A revert deploys: the item reopens, leaves number 1 and joins number 3.
- **(bu)** A repo with a red baseline and a secret in history: the pull request waits for the acknowledgement; level 2 is proposed; a `ci-failure` event starts nothing.
- **(bv)** Two people: a Propose-level accept is refused, a Build-level one runs; a person in no team is a non-member.
- **(bw)** A red check on the protected branch: the service opens the item, `sre` runs, the pull request waits at approve-merge.
- **(bx)** `replay --runner next`: zero forge writes, one table; a live request starts first.
- **(by)** Eight silent weeks: a change that would auto-merge waits for a person; an owner's merge lifts the rule.
- **(bz)** A fresh install: runs are refused until the restore check passes; `kill --app` stops one app; one page reaches both destinations.
- **(ca)** Baseline and criteria pull requests at onboarding; a week-12 note reads "cannot tell" on a short baseline and "better" on a fixture with a known change; a criteria edit voids it.
- **(cb)** A host session opens and closes: two events, one digest line.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. **Dry-run install** in an account we own, treated as a client's: a new GitHub organisation, App, Langfuse project and key; `install.sh` on a clean KVM VM; one existing repo onboarded; the first merge, through the tracker and the release step.
3. **Drills pass, timed:** a restore from the stored dump; the kill switch at all three levels; a 30-minute grant that expires, with its session in the digest and the cloud audit log.
4. **One heartbeat and one value judgement match hand counts**, on ring 0's own history (delivery spike 2, value spike 1).
5. One `replay` table on ring 0; one release promoted to `stable` and merged from the update bot's pull request.
6. **Counsel and broker letters are on file** (K1). The sheet for the dry run is filled.
7. Ring 0's items are in the tracker; decision 56 is recorded as retired.

## 11. What stays manual

- **The first real client install:** the client creates the cloud account, App, Langfuse organisation and Console key; we run `install.sh` in the onboarding session under a grant; the client vaults the dump key and break-glass login.
- The client merges every onboarding, criteria and Policy pull request, fills `CODEOWNERS` and commits the `.github/**` templates.
- The sheet and cover pages; promotion; the fleet list; the 90-day drill; the four exit checks and the exit pull request (C4).

## 12. Spike S8 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| TR-1 | Do issue events give completion and reopen times, and can "Merged" be a label with close-on-merge off? | A project status field; else numbers 1 and 2 read "no release data" |
| OP-1 | A 30-minute, per-client grant and the `pam_exec` hook on the first cloud; nested KVM for E2B there (RT-1b) | Another instance type or cloud; never a standing key |
| OP-2 | Does `patch.stale` count from the day a release is offered? | Count from publication and say so |
| VA-1 | Criteria, d and one judgement by hand for ring 0; which statistics package? | Notes print facts only, every word "cannot tell" |
| CO-2 | Review minutes against a week of hand-timed reviews | Number 7 stays hidden |
| CS-1 | Does `validate` ignore the sheet under `.factory/`? | The sheet moves to `.github/` |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | The first tracker adapter | GitHub Issues: the client already holds the organisation (C1), so no new vendor or credential. Linear when a pilot uses it |
| 2 | The cloud for the dry run | The first likely pilot's cloud, if known; else the cheapest that passes OP-1. Build for one |
| 3 | `sre` triggers at launch | The three polled kinds. `alert` and `schedule` need webhooks and a clock: v1.x |
| 4 | Slack for a client's team | Pages and digest only; people use the CLI and MCP doors. The full chat door stays v1.x, as the roadmap says |
| 5 | Multi-app fields | Out. The first pilots are one app each; a second coupled app is the named need |
| 6 | The statistics package | `statsmodels`, pinned, in a network-less job the client's CI can also run; decide after VA-1. No hand-written statistics (value 4) |
| 7 | A real verdict needs 12 weeks | Exit on ring 0's history and fixtures; the first client note is the pilot's week 12 |
| 8 | Closed ring 0 items | Export open items only; closed ones stay as text-free rows |
