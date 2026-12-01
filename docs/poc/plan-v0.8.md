# v0.8 Launch-ready build plan

> **Status: v1, reviewed — 2026-11-30** (see [Review changes](#review-changes)). It extends the [v0.1 plan](plan.md) and the [v0.2](plan-v0.2.md) to [v0.7](plan-v0.7.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [onboarding](../onboarding/README.md), [delivery](../delivery/README.md), [value](../value/README.md), [operator model](../operator-model/README.md), [compliance](../compliance/README.md), [signals](../signals/README.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [cost](../cost/README.md), [agents](../agents/README.md), [business](../business/README.md) and decisions 16, 36 to 38, 42 to 44, 49 to 52, 56, C1 to C5, C7 and K1 (42 and 43 need no code: §11). Its own choices are marked *(ours)*; see §13.
>
> **Numbering (provisional).** Checked against the v0.7 plan as it reads on 2026-11-30: its migrations are `20261206…`, its invariants end at 69 and its scenarios at (bq). So this plan's migration prefix (`20261207…`), invariants (70 on) and scenarios ((br) on) stand; V8-0 renumbers them if v0.7 moves. Invariants are written `inv-NN`; a bare number is a decision.
>
> **Build limit.** No test touches a cloud account, a real tracker, Langfuse or a model. Code is proven on fakes and contract suites. The real account is spike S8 and wave D.
>
> **Thin rule.** Only what the first paid pilot needs (vision §8, step 2). The rest waits for a named need (§2).
>
> **Owner calls, Round 11 (2026-12-01).** Applied in the text below: 59 (budgets record only), 60 (default levels from repository writers), 61 (replay grades with the locked pack's `detect` and `baseline`), 62 (operator access: the cloud-managed pass only), 63 (the service records the offered release), 68 and 75 (auto-merge: low-risk only, on repositories the client marks review-optional). 58 is v0.7's.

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
| Nightly encrypted dump, tested restore, health endpoint, four pages (the three `ERROR` cases and `patch.stale`), kill at run, app and factory | Managed Postgres; a Langfuse alert; the private-raise page (it needs an `alert` run) |
| Tracker door: one seam, the GitHub Issues adapter *(call 1)* | Linear, Jira, support-tool intake: a pilot that uses one |
| The release step, as a client-owned CI template | Deploy events in the service; webhooks |
| Heartbeat numbers 1 to 8, the baseline series, the miss line, the no-owner rule | Per-lane breakdowns beyond delivery's rule |
| Value: criteria, baseline, the note with its three words | The contrast app; the sales tally (by hand) |
| Onboarding steps 3 and 5, levels 3 and 4, `dataBoundaries`, `ceilings.models`, `HANDOVER.md` | `readers`, `path`, `environment`, cross-app changes: a pilot with two coupled apps *(call 5)* |
| `levels.*` from host teams; several people; opaque IDs everywhere; forget-on-request | The full chat door, Teams, the daily "needs you" message (decision 51), external agents (decision 52) *(call 10)*; clearing `private` |
| The `sre` agent on three polled triggers *(call 3)* | `alert`, `schedule`, `backlog`, the security pack, script monitor |
| Auto-merge: report-only by default, with the no-owner and non-member blockers; the switch (decision 68) merges the lowest tier with no click, only on repos the client marks review-optional (decision 75) *(call 9)* | A merge with no person above the lowest tier, or on a repo that keeps required reviews |
| `replay` with the held-out grader and cost's two columns | Scheduled replay; a second harness |
| Rings: stable channel, promotion script, `patch.stale`, a fleet-list template | A canary ring; a central bot |
| Operator access record; the compliance kit; Node 24 | SOC 2; snippet scan; Presidio; `ask`, curator, shadowing, `core:new-product`, campaigns |

## 3. How each part works

### 3.1 Install and operations

- **`core/deploy/`** holds `install.sh`, `deploy.example.yaml` and the hook; `install.sh` runs v0.6's `core/compose.yaml` with the image by digest. The script is idempotent and refuses a host with no KVM. It adds no user, SSH key, token or agent of ours to the host.
- **The image** reaches the client's registry through `packs/kit/ci/mirror.yml` *(ours)*, a client-owned job that copies the promoted digest with the job's own token. Nothing of ours pushes to a client.
- **The client's own accounts** (C1): its GitHub App, Langfuse project and model key. The App gains three permissions, listed in the checklist: issues (write) on the tracker repo, organisation members (read) and security alerts (read). It still has no `workflows` or admin permission (identity). The service binds a private address; people reach it over the client's network. No public listener *(ours)*.
- **Credential registry.** `DeployConfig.credentials[]`: `{name, file, host, methods, pathPrefixes, header, owner, rotatesOn, production: false}`. Values stay in 0600 files or Compose secrets. v0.7's `modelKey.file` becomes the entry `model`. A run gets only the names in `Policy.apps.<app>.credentials`; the accept screen lists them. `production: true` fails start (decision 7), as does a key with a known live prefix (identity's fixed check).
- **Dump.** Nightly `pg_dump`, encrypted with `age` before it leaves the host, sent through the `DumpStore` seam to storage the client names. The host holds only the `age` recipient (the public half). The client's vault holds the key. One adapter, `packages/dump-s3` *(ours; call 2)*: its credential is the host's instance role, limited to put, get and list on one prefix.
- **Restore gate.** `factory-admin restore --check --identity -` (the key on stdin; a path is refused) restores the latest dump into a scratch Postgres and compares row counts. The client's contact supplies the key file for that command; it is never stored on the host.
- **`factory-admin`** is new here: a host-only binary in the service image, not a door. V8-0 scaffolds `service/src/admin.ts` with one command table; V8-4, V8-8 and V8-11 each export their command. Until one check has passed, no lane but `session` starts: `install-incomplete`.
- **Health.** `GET /healthz`, fixed fields: version, image digest, isolation, export backlog, last dump and restore-check ages, host-update and image ages, last offered release.
- **Pages.** The three `ERROR` cases and `patch.stale` go to two destinations: ours and the client's contact. Each is an outbound, write-only webhook; ours is one per client. The private-raise page waits for `alert` (v1.x).
- **Kill switch.** `kill --app <name>` joins run and factory: it blocks the app's claims, stops its proxies and destroys its sandboxes, in v0.1's `RunControl`.
- **Operator access (decision 62).** The cloud-managed 30-minute pass only: a per-client grant through the cloud's own tool (AWS: two closed roles, `asf-operator-read` and `asf-operator-write`, opened for the window with MFA; a one-minute key for the host's own login user). Read and write are cloud roles, not OS users; the install adds no OS user or key. A `pam_exec` script posts every session's open and close to a Unix socket; the service writes `operator.access {kind, at, account: root|other}` and the digest lists it. The cloud audit log, which names the role, is the record.

### 3.2 The tracker door

- **The tracker is the source** for an item's existence, title, text, author and completion. The service keeps the key, the tracker ID, the app and its queue state: no title, no text. Approved briefs stay in the run log.
- **One tracker repo**, named in `DeployConfig.tracker {adapter, repo, label, keyPrefix}`. If any app repo is public, it must be private, or onboarding stops before the first lane (signals).
- **Keys** *(ours)*: `<keyPrefix>-<issue number>`, default prefix `GH`. `WorkItemKeySchema` widens to `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$`, so `ASF-n` still parses. A key is never written as `#n`, and close-on-merge is off (TR-1), so no commit text closes an item.
- **`request` at any door** creates the tracker item. An item created in the tracker is found by a poll of one label *(ours: `factory`)*. After accept it runs on trigger `request`; `backlog` stays refused.
- **The gate** (signals 1). An item a door created for a level-holder is a member item. A polled item is judged by the service: `authorOf` → `people` → level. A bot, a missing author or a forge error is a non-member. A non-member item gets triage only, until a member accepts the brief; its fix carries the `non-member` auto-merge blocker for good. Its triage is start class `background` (v0.7 3.3); budgets are record only (decision 59), so at 80% of the month a flood of issues is warned about and reported, and the provider's spend limit is the hard stop.
- **Two views.** `ItemFacts` (key, status, times) is all a run or a digest gets. Only the tool-less triage step calls `rawText` (signals 2); the text is capped, masked and checked for hidden text like v0.1's request text. Door rows show the key and the tracker link; a title comes only from a brief.
- **Statuses.** Merge sets "Merged"; the service never closes an item. Completion, cancellation and reopening are read back with their times.
- **Ring 0 migration.** `factory-admin tracker export` creates one issue per open item and writes the mapping. Text columns are dropped by the second migration (§6). The mapping keeps old `ASF-n` keys readable.

### 3.3 The release step

Not service code: `packs/kit/ci/release-mark.{yml,mjs}`, which a person commits under `.github/**`. On a production deploy it reads the keys in the deployed commits under the app's root, comments "released in `<app>@<version>`" and completes the item, only if it reads "Merged"; any other key gets no write. A revert or an older version comments "rolled back" and reopens it. Its token is the job's own, behind the protected environment.

### 3.4 Heartbeat, value and the no-owner rule

- **One script, `packages/heartbeat`**: pure functions over run rows, forge facts and `ItemFacts`. No store, no model, no network.
- **Week mode** fills the digest block. v0.4's PoC inputs go: completion is item status, so 1 and 2 read "no release data" where no release step runs. Number 3 adds reopened items. Numbers 4 and 7 need three reviewers. Small counts follow delivery's rule. A reader sees only apps they can read on the forge.
- **Review minutes** (number 7): forge review events in sessions, labelled "a floor" (cost spike 2). The miss line is delivery's.
- **Series mode** runs over any range of weeks. At onboarding the service opens one pull request with `.factory/value/criteria.md` and `baseline.csv`; at weeks 12 and 24, then every 12, one with `week-NN.md`. No run takes part.
- **The judgement** is value §3's fixed rule and table, unchanged. An edit to the first three criteria lines voids the verdict. The model's package is spike VA-1 *(call 6)*: `judge` and `simulate` are thin calls to it, and V8-5 starts them after VA-1 is written down.
- **The client can rerun it** in its own CI: `packs/kit/ci/value-rerun.yml`.
- **No owner, no auto-merge.** If no person named for `.factory/**` in `CODEOWNERS` has merged a pull request or accepted a brief for 8 weeks, or the file names nobody, every merge decision is approve-merge: `autoMergeReport` gains the blocker `no-owner`, with one digest line and one notice. The auto-merge switch, `mergeTiers.autoMerge.mode` (decision 68), is `report-only` by default and inv-43 stands; `low-risk` merges the lowest tier with no click, and only on a repo marked review-optional (below) *(call 9)*.
- **Review-optional repos (decision 75).** `Policy.apps.<name>.reviews: optional`, in the factory's own policy (a person's merged pull request; a pack policy cannot set it: the subset refuses it and the combine floor drops it). The §11 CI credential check reads the mark: unmarked (the default), the default branch needs one approval and a code-owner review, as before (decision 49); marked, it may need none, but must still require a pull request and at least one status check, block force-push and deletion, keep the App off the bypass list, and have `CODEOWNERS` name the owner. The mark is part of the check's cache key. With the switch on, a lowest-tier run merges only on a marked repo and only when every fact passes again right before the merge (a marked repo that lost a guard refuses `branch-rules`); on any other repo it stays report-only with one `merge.auto` refusal, `reviews-required` alone (expected, not an error). Onboarding records the mark: when the new repo's rules need no review, the control pull request adds `reviews: optional` and a line saying so, and the person who merges it confirms the choice. `status` and the digest show the switch, which repos are review-optional and every `merge.auto` row.

### 3.5 Onboarding, levels and people

- **`core:onboard` gains** step 3 (history aggregates by fixed tools), the history secret scan, step 5 (context drafts) and `HANDOVER.md` with the four exit checks.
- **Levels 3 and 4** are onboarding §4's fixed checks. The service proposes `Policy.apps.<name>.triggers`; a person merging it is the gate. At level 3 it proposes only the three event kinds: `backlog`, `schedule` and `alert` stay refused by the subset.
- **`dataBoundaries.deny`** paths are never checked out; `history` is `none` or `aggregates` (`full` stays refused); `ceilings.models` bounds tiers.
- **People.** `levels.{ship,build,propose}` map host teams (or `writers`, the control repository's writers); an unknown person is a non-member. With no `levels` (decision 60): the configured owner Ship, the control repository's writers Build, its readers Propose. The requester's level is read again at each step start; if it is gone the run waits (identity 8). v0.7's `levels` refusal ends. Every stored actor becomes an opaque ID (v0.4, call 4); `factory-admin forget <id>` drops the link row; text-free log rows stay 12 months (C7).
- **Doors.** CLI and MCP serve every level-holder through the forge login. Slack stays one pinned workspace and user, plus the two page destinations *(call 4)*.

### 3.6 `sre`, replay and rings

- **`sre`.** One poller reads three fixed event kinds from the forge: a red check on the protected branch, an update-bot pull request, a security advisory. The service opens the item from fixed fields, with no free text (decision 50), if the app's `triggers` list the kind. Its brief is a service-built row of the same fields; nobody accepts it. The pull request is `sre`'s own, on `factory/**`.
- **Replay.** `replay --runner next` (Ship level). The set is fixed first. It is the newest merged items of 30 days with a stored brief and merged tests, private and cancelled ones left out, at most 200 runs. Each item runs three times per runner from the stored brief, with no work item, no `raise`, no branch; `dataBoundaries` apply. The grader adds the merged test files in a fresh sandbox with `egress: none` and runs the locked pack's `detect` and `baseline` steps, as onboarding step 2 did (decision 61; no test command is configured); no test command found grades `infra`. The worst-case cost prints first; replays wait behind live work.
- **Rings.** `packs/kit/update-bot/` is a config for the client's own bot: it follows the `stable` tag of the pack and the image. The bot opens a pull request with the pinned digest; the client merges it. The service reads that open pull request through the forge hourly and records the offered digest and the day it first saw it (decision 63); `patch.stale` counts from that day. `scripts/promote.sh` refuses a release younger than 7 days on ring 0 (one day with `--security`), then moves `stable` and writes ring 0's page and failed-run counts into the release notes. The fleet list holds client names, so it lives in our private operations repo; this tree ships only `packs/kit/fleet.example.yaml`.

### 3.7 The compliance kit

`packs/kit/compliance/` holds the sheet and the two cover-page templates; `packs/kit/ci/licence-check.yml` runs ScanCode, and onboarding proposes its check name in `mergeTiers.*.require` where the client has no licence check of its own. No service code. `validate` ignores the sheet (spike CS-1). Nothing is used before counsel has read it (K1).

## 4. Changes per package

Paths under `core/`, except `packs/core` and `packs/kit` (repo root; `packs/kit` is the stack's C12 folder, not `packs/core/kit`, which is run text).

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `service/src/context.ts`, `store/migrations` | §5, §6 |
| `packages/tracker-github` (new) | `src/{tracker,mapping,poll,index}.ts`; `test/fake-issues-server.ts` |
| `packages/dump-s3` (new) | `src/index.ts`; a local fake server in `test/` |
| `packages/heartbeat` (new) | `src/{week,series,judge,simulate,render,review-minutes}.ts`; `test/fixtures/*.csv` |
| `packages/service/src` | New `items/**`, `events/**`, `people/**`, `credentials/**`, `replay/**`, `value/**`, `ops/{dump,restore,pages,access}.ts`, `admin.ts`; changes in `{intake,publish,gates,review,onboard,run,egress}/**`, `observe/digest*.ts`, `health.ts`, `wiring.ts` |
| `packages/spec/src` | `subset-table.ts`: `levels`, `apps.*.credentials`, the three event kinds in `apps.*.triggers`, `dataBoundaries`, `ceilings.models`, `runners.next`, the `sre` agent, refused → enforced. `mergeTiers.autoMerge` stays `report-only` but for `mode` (decision 68, enforced); `apps.*.reviews` (decision 75) enforced; a pack policy setting `low-risk` or `optional` is refused |
| `deploy/**`, `Dockerfile`, `compose.yaml`, `scripts/promote.sh` | 3.1, 3.6 |
| `package.json` (`engines`), `Dockerfile` base, `.github/workflows/core.yml` | Node 24, in V8-0, so no toolchain moves mid-wave. The licence gate is re-run on it first |
| `packs/core`; `packs/kit/**` | `agents/sre.md`, onboard scripts and templates; 3.3, 3.6, 3.7 |

## 5. Contract deltas (wave A, one agent, applied first)

**`packages/seams/src/`**
```ts
interface ItemFacts { key: string; trackerId: string; status: 'open' | 'merged' | 'completed' | 'cancelled';
  completedAt: Date | null; reopenedAt: Date[] }   // no text, no author: the service judges membership (3.2)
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
- `contract/small.ts`: `dumpStoreContract`, run on `FakeDumpStore` and on `dump-s3` against its fake server. `fakes/`: `FakeTracker`, `FakeDumpStore`.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `LEVELS`; `EVENT_KINDS = ['ci-failure','dependency-update','security-update']`; `RUN_TRIGGERS` gains them and `replay`; `LANES` gains `maintenance`; `KILL_SCOPES = ['run','app','factory']`; reason `install-incomplete`; `AutoMergeBlocker` gains `no-owner`, `non-member`; `VERDICTS` |
| `config.ts` | `EffectivePolicy.{levels, apps, dataBoundaries}`; `ceilings.models`; `DeployConfig.{credentials, dump, pages: [ours, client], tracker, listen, channel}` |
| `actions.ts` | New `replay {runner}` → `ReplayTable`; `kill` gains `app`; `request` returns the tracker key; `DigestView.heartbeat` to eight rows, `miss?`, `noOwner?`, `operatorSessions`, `valueNote?` |
| `events.ts` | `operator.access`, `patch.stale`, `item.gated`, `event.item_opened`, `value.note`, `owner.absent`, `install.restore_checked`, `page.sent` |
| `ids.ts`, `store.ts` | `WorkItemKeySchema` as 3.2; `itemRef`, `putItemRef` (both over `work_items`), `trackerCursor`, `replaySet`, `ownerActivity`, `forgetPerson` |

`ServiceContext` gains `tracker`, `dumpStore`, `people`, `heartbeat`. `RunStepRequest` gains the replay form (no work item, no publish, no `raise`), so V8-10 calls `StepExecutor` and edits nothing in `run/**`.

## 6. Data model

Two forward-only migrations; prefixes are provisional.
```
20261207000000000_launch.sql
  work_items:    gains tracker_id UNIQUE NULL, gated boolean, event_kind NULL; the key CHECK and default follow 3.2;
                 requester_id bigint becomes requester uuid NULL (person_ids.opaque_id). No second item table
  tracker_cursor, replay_sets (id, runner, items jsonb, fixed_at), replay_results (set_id, item, runner, n, passed, usd)
  factory_state: gains restore_checked_at, last_dump_at, last_offered_release, offered_at
  runs:          trigger CHECK gains 'replay'; replay_set_id NULL; work_item_id and brief_id may be NULL only with it
  run_log, run_steps: forge IDs in actor columns and in run_log.data rewritten to person_ids.opaque_id, once, by the
                 migration owner with the append-only trigger off for that statement (v0.4 3.5's deliberate pattern)
20261207000000001_items_out.sql         -- V8-14, after the export
  work_items:    requester_login and request_text_id dropped, with their `request` rows in run_text
```

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.7 §7 and are provisional.

| # | Invariant | Test |
|---|---|---|
| 70 | **Items live in the tracker.** The service stores no item title or text beyond briefs, which expire as before (decision 56's end) | Schema test: no text column or text reference on `work_items`; no `request` kind in `run_text`. E (br) |
| 71 | An item no level-holder created starts only triage, on any trigger, and its fix never auto-merges (signals 1) | Table: author × trigger × path. Unknown author, bot author and forge error fail closed. `gated` is one-way in the database; the `non-member` blocker is in every report. E (bs) |
| 72 | A run reads the approved brief, never raw item text (signals 2) | Type test: only `triage` imports `rawText`. A canary in an issue body is in no step input, tar or span |
| 73 | The service stamps the key and never completes an item (signals 3) | `trackerContract`; `Refs: <key>` only, never `#n` or a closing keyword. E (br), (bt) |
| 74 | The heartbeat has at most eight numbers, each with its count, the same rule on both sides, and no per-person row (delivery) | Property test on random weeks. Under three reviewers 4 and 7 are absent. Schema: no person key |
| 75 | With no active owner of `.factory/**`, nothing auto-merges (delivery 1) | Fake clock on both sides of 8 weeks; an empty `CODEOWNERS`: the `no-owner` blocker. inv-43 still green: no merge call without a person. E (by) |
| 76 | No run computes, writes or merges a value file; the three words follow the table | Synthetic series with a known change: all three words. E (ca) |
| 77 | An app starts only the triggers a person merged; denied paths never reach a sandbox; a secret in history blocks the onboarding pull request | Level fixtures 1 to 4. A tar of the checkout holds no denied path. E (bu) |
| 78 | A person acts at their level from host teams; missing data means non-member | Table: team × action. Forge down → refused. A level removed mid-run: the next step waits. E (bv) |
| 79 | A run gets only the credentials listed for its app, each bound to host, method and path; none is a production credential (identity 5, decision 7) | `proxyContract` with two apps and two canaries. An unregistered name fails apply |
| 80 | A replay publishes nothing, has no `raise`, waits behind live work and is graded only by the service with held-out tests (agents 3, 4) | `FakeForge` and `FakeTracker` record zero writes; a set over 200 runs is refused. E (bx) |
| 81 | An event item is built from fixed fields only (decision 50) | Hostile text in a check name, branch and advisory title: none reaches the item body or a brief. E (bw) |
| 82 | No dump leaves the host in clear or can be read with what the host holds, and no lane but `session` starts before a restore check passes (runtime) | `FakeDumpStore` receives only `age` headers. `DeployConfig` has no field for an `age` identity. E (bz) |
| 83 | Kill works at run, app and factory; an `ERROR` page is sent only after the service has stopped the run, and every page goes to both destinations | An app kill leaves the other app's step alive. One destination down: the other still gets it |
| 84 | Every host session the hook sees is recorded; nothing of ours reaches two clients (operator 1, 3) | Structural: `DeployConfig` holds one organisation and no endpoint the service reads from; the page webhooks are write-only. `install.sh` on a scratch root adds no key, user or token. E (cb) |

## 8. Work packages

| ID | Owns | Builds | Acceptance |
|---|---|---|---|
| **V8-0** Contracts | `api/**`, `seams/**`, `service/src/{context,admin}.ts`, first migration, scaffolds, Node 24 (§4) | §5, §6, the fakes | `tsc`, gates, the licence gate on Node 24. Human-merged |
| **V8-1** Store | `packages/store/src/**` | §5's queries; the opaque-ID rewrite | The migration applies over a v0.7 database; `forgetPerson` leaves log rows |
| **V8-2** Spec | `packages/spec/src/**` | The subset moves of §4 | A pack cannot widen `levels`, `triggers` or `credentials` |
| **V8-3** Tracker adapter | `packages/tracker-github/**` | 3.2 on the fake server | `trackerContract`; inv-73 |
| **V8-4** Items and events | `service/src/{items,events,intake,publish}/**` | The gate, the poll, `sre`'s three kinds, the export | inv-70 to inv-72, inv-81 |
| **V8-5** Heartbeat | `packages/heartbeat/**` | 3.4's script, all modes | inv-74; inv-76's table; a hand-counted fixture week |
| **V8-6** Value and digest | `service/src/{value,gates,review}/**`, `observe/digest*.ts` | The value pull requests, the block, the miss line, the two blockers, "Merged" at merge | inv-75, inv-76; inv-71's merge half |
| **V8-7** Onboarding | `service/src/onboard/**`, `packs/core/**` | 3.5's steps, levels, `sre` card | inv-77; a red baseline still onboards |
| **V8-8** People | `service/src/people/**` | Levels from teams, the listener rule | inv-78 |
| **V8-9** Credentials and control | `service/src/{credentials,egress,run}/**`, `packages/proxy/**` | The registry, app kill, the level re-read | inv-79, inv-83's kill half; inv-62 still green |
| **V8-10** Replay | `service/src/replay/**` | Set, runs, grader, table | inv-80; the 80% rule warns (decision 59) |
| **V8-11** Operations | `service/src/ops/**`, `service/src/health.ts`, `packages/dump-s3/**`, `deploy/**`, `Dockerfile`, `compose.yaml` | Dump, restore, health, pages, hook | inv-82 to inv-84; the Compose structural test of inv-57 |
| **V8-12** Kit | `packs/kit/**`, `scripts/promote.sh` | 3.3, 3.6's rings, 3.7, the mirror job | `release-mark.mjs` on the fake issues server; `actionlint`; every action pinned; `promote.sh` refuses a 3-day-old release |
| **V8-13** Doors | `cli`, `mcp`, `slack` | `replay`, `kill --app`, the new digest fields | One catalogue; no output names a person or holds an item title |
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
- **(bs)** A bot-created item with an instruction in its body: triage only. A member accepts; the `docs/**` fix reports `would auto-merge: no (non-member)`.
- **(bt)** A revert deploys: the item reopens, leaves number 1 and joins number 3.
- **(bu)** A repo with a red baseline and a secret in history: the pull request waits for the acknowledgement; level 2 is proposed; a `ci-failure` event starts nothing.
- **(bv)** Two people: a Propose-level accept is refused, a Build-level one runs; a person in no team is a non-member.
- **(bw)** A red check on the protected branch: the service opens the item, `sre` runs, the pull request waits at approve-merge.
- **(bx)** `replay --runner next`: zero forge writes, one table; a live request starts first.
- **(by)** Eight silent weeks: a green `docs/**` change reports `no-owner`; an owner's merge lifts it, and the next one reports `would auto-merge: yes`. No merge call without a person in either.
- **(bz)** A fresh install: runs are refused until the restore check passes; `kill --app` stops one app; one page reaches both destinations.
- **(ca)** Baseline and criteria pull requests at onboarding; a week-12 note reads "cannot tell" on a short baseline and "better" on a fixture with a known change; a criteria edit voids it.
- **(cb)** A host session opens and closes: two events, one digest line.
- **(cd)** The auto-merge switch (decision 68): off, a green `docs/**` change only reports; on, on a review-optional repo, it is refused `reviews-required` while the rules want the owner and merges with no click once the client relaxes them; a higher tier stays report-only.
- **(ce)** Review-optional repos (decision 75): with the switch on, an unmarked repo stays report-only under any rules (`reviews-required`, once per head; the owner's approval merges); a marked repo that lets force-pushes through is refused `branch-rules`, and merges once the block is back. `status` and the digest show both.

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
- The client merges every onboarding, criteria and Policy pull request, fills `CODEOWNERS` and commits the `.github/**` templates. Its code owner approves every run we start (decision 49), by branch protection.
- A write grant needs the client's contact as approver; we sign in with a hardware key and keep no token on a laptop (operator model).
- Pricing and positioning (decisions 42, 43): contract and sales text. The fee and the review slots are constants in `criteria.md`.
- The sheet and cover pages; promotion; the fleet list; the 90-day drill; the four exit checks and the exit pull request (C4).

## 12. Spike S8 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| TR-1 | Do issue events give completion and reopen times, and can "Merged" be a label with close-on-merge off? | A project status field; else numbers 1 and 2 read "no release data" |
| OP-1 | A 30-minute, per-client grant and the `pam_exec` hook on the first cloud; nested KVM for E2B there (RT-1b) | Another instance type or cloud; never a standing key. **Decided (62):** the cloud-managed pass only |
| OP-2 | Does `patch.stale` count from the day a release is offered? | Count from publication and say so. **Decided (63):** from the day the service first sees the update bot's pull request |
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
| 9 | Real auto-merge. v0.7 left it "after this rung"; this plan first assumed it without building the switch | **Decided (decisions 68, 75).** The switch ships, off by default, turned on by a human-merged policy line; it merges only the lowest tier, re-reading every blocker right before the merge, and only on repos the client marks `reviews: optional` (GitHub refuses an unapproved merge on a repo that keeps required reviews). Every other repo and tier stays report-only, and the pilot's would-auto-merge counts still feed decision 44 |
| 10 | The roadmap's "closes 49 to 52". 51's daily message and 52's external agents need per-person chat and OAuth clients | v1.x, with the chat door. 49 is branch protection, 50 is `sre`. Amend the roadmap line |
| 11 | The work-item key on GitHub Issues | `<prefix>-<n>` (3.2). `#n` would let commit text close an item and reads wrongly from another repo |

## Review changes

Review of 2026-11-30 against the roadmap, the designs and decisions named at the top, the values, the v0.1 to v0.7 plans and the code under `core/` (`api`, `seams`, the initial migration, `context.ts`). Numbering was checked against v0.7 and stands: migrations `20261206…`, invariants to 69, scenarios to (bq).

| Finding | Change |
|---|---|
| **Blocker, safety.** Real auto-merge was assumed (inv-71, inv-75, (bs), (by)) but v0.5's `AUTO_MERGE_MODE` has no setter and no package built one | §2, 3.4, §5: report-only stays; `no-owner` and `non-member` are blockers; call 9 |
| **Blocker, safety.** The restore check needed the dump key on the host; the "ours" page destination was a central endpoint, against inv-84; `install.sh` could leave standing access | 3.1; inv-82, inv-84; §11 |
| **Blocker, safety.** The adapter set `ItemFacts.author`, though only the service knows levels; a bot author and a flood of issues had no rule; the key shape was open, and `#n` lets commit text close an item | 3.2, §5; inv-71, inv-73; call 11 |
| **Blocker, build.** `item_refs` doubled `work_items` (runs point at it); `title` is not a column; `run_log` is append-only and holds forge IDs in `data` too; replay runs need nullable item and brief; `ops_state` doubled `factory_state` | §6; inv-70 |
| **Blocker, build.** Nobody owned `intake`, `publish`, `review`, `run`, `egress`, `health.ts`; `digest/**` and `control/**` do not exist; `factory-admin` and the `DumpStore` adapter had no home; Node 24 moved mid-wave | §4, §5, §8 |
| **Build.** `kit/` clashed with `packs/core/kit`; the stack puts C12 in `packs/kit` | Paths |
| **Fidelity.** The private-raise page needs an `alert` run, which is out; `backlog` was open; promotion skipped the 7 days and the one-day security rule; replay lacked its set rule and 200-run bound | §2, 3.1, 3.5, 3.6; inv-80, inv-83 |
| **Fidelity.** Missing: the private-tracker check, text handling at triage, the level re-read (identity 8), the readers rule, the licence check in `require`, App permissions, decisions 42, 43 and 49 | 3.1 to 3.5, 3.7, §11 |
| **Values.** The fleet list names clients, and this tree goes to every client; nothing said who pushes the image to the client's registry | 3.1, 3.6 |
| **Thin.** Decisions 51 and 52 and clearing `private` are not built, against the roadmap's "closes" line | §2; call 10 |

