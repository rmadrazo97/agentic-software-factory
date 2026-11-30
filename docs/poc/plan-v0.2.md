# v0.2 Attended build plan

> **Status: v1, reviewed — 2026-11-30** ([review changes](#review-changes)). For the owner to accept, then for coding agents to build. It extends the [v0.1 plan](plan.md) ("v0.1 §n" below) and rewrites none of it. It adds no design: everything comes from the [attended lane](../attended-lane/README.md), the [roadmap](../08-roadmap.md) (v0.2) and decisions 48, 53 and 54. Choices this plan had to make are in [§12](#12-choices-taken-and-open-calls).

## 1. Goal and "you can now"

**Goal.** Finish the attended lane on the v0.1 code: safe handoff in both directions, and a review budget that binds.

**You can now:**
```
factory start ASF-7 --agent claude
#   ASF-7 has a failed or cancelled run: the takeover check reads the run branch's diff.
#   Clean: opens your claude on new branch session/ASF-7 at the run's head.
#   Hits: prints "AGENTS.md  instruction" and stops. Read them on GitHub, then:
factory start ASF-7 --agent claude --reviewed 3f9c…(40 hex)    # opens only that commit
#   every start prints: "your unreviewed session pull requests: 2 · waiting for a slot: 1" (warning from 2, as v0.1)

factory retry ASF-7      # hand over: the run's branch starts at your open session/ASF-7 pull request head
factory needs-you        # session rows now show "waiting for a review slot (1 of 2 ahead)"
#   a ready session pull request inside the lane number gets a review brief comment and factory/verify
```

## 2. Scope

| In v0.2 | Out (rung) |
|---|---|
| Takeover check and `--reviewed <commit>` in the launcher; a run branch opens only as a new `session/<key>` branch | Stopping or resuming a run from `start` (never: attended invariant 1) |
| The `session` lane's `maxOpenPRs` enforced at the review step; the "waiting for a review slot" row and status | Fairness between people; per-person numbers (attended lane) |
| Review briefs for ready `session` pull requests, by the v0.1 `verify` step | The service merging a `session` pull request (the owner still merges their own, v0.1 §11) |
| A run that starts from the requester's open `session` pull request head | Editing an accepted brief before handing over (no brief-edit action exists; §11) |
| `retry` on a `cancelled` item, so a killed run can be handed back | Fix-up, state hooks, session telemetry (cut in decision 48) |
| The lane number asked at `--init-repo` (decision 53) | Second repo, MCP door actions, Slack `retry` (v0.3) |

**New surface, counted (value 1).** No action, table, column, spec field, schema file, package, dependency, seam method or telemetry attribute. Added: one CLI flag, one commit status context, one migration (a relaxed `CHECK`, an index), two log events, one widened item transition, three service-internal contracts, three refusal rule codes, one private local ref prefix, two store methods.

## 3. How each part works

**3.1 Which pull request is a session pull request of an item.** Open, not authored by the App, authored by the configured owner, head branch exactly `session/<key>` in the app's own repo (the branch `factory start` creates). The service confirms the head with `listBranches` (same name, same SHA), so a fork head never qualifies. An owner pull request on any other branch has no item: it keeps its v0.1 row, counts in the lane and gets no review brief (signals 1).

**3.2 Review slots.** A pure function of forge state; nothing about a session is stored.
1. Take the app's open, non-draft pull requests of 3.1's author rule, ordered by number.
2. The first `maxOpenPRs` hold a slot. The number is `EffectiveConfig.attended.maxOpenPRs` of the applied configuration (the protected head). Validation refuses a number above `ceilings.maxOpenPRs`; the slot function takes the smaller of the two as well. No `attended` lane declared means the number is 0: every pull request waits, and the status says "no session lane number" (§12 call 8).
3. A pull request leaves the count when it is merged, closed or set back to draft. Drafts and pushed branches never count.
4. The service sets `factory/review-slot` on each head: `success` ("in review") or `pending` ("waiting for a review slot, n ahead"). No ruleset requires it, so nobody's tool is locked (value 2). A status is written only when it differs from what `checks` returns for that head. The service's own check maths (session row states, the review brief's checks, the tier) ignores every `factory/*` context, so a pending slot status never reads as a red or unfinished check.
5. An unreadable lane number or pull request list means no slot is granted and no status is changed (fail closed, inv 16).

**3.3 Session review brief.** For a slotted pull request with an item, whose head has no brief yet:
- The service runs the v0.1 `verify` step (v0.1 §6: same argv, tools `Read,Grep,Glob`, same input and output shapes) on the head, with the item's accepted brief (no accepted brief, no step). The step row has no run; `commit_sha` holds the head. `StepInputSource.forRunToken` serves this step's `VerifyInput` from the item and `commit_sha`: `baseSha` is the merge base with the default branch.
- It starts only when the head's checks have finished, `factory/*` contexts aside, as a run's verify does (v0.1 §12); a head with no checks follows v0.1's `no-checks` rule.
- **Overlay.** The checkout replaces `.claude/**` and `.mcp.json` with the protected head's versions, so preflight's byte compare (inv 5) holds unchanged. Replace means delete, then add: a file under `.claude/**` that the protected head lacks is absent. The step input's diff shows the real change. The overlay is for run-less verify steps only.
- The same start checks as a run apply (paused, harness pin, preflight, CI credential check, sandbox). Queued runs take the sandbox slot first.
- The service posts the review brief comment with its own facts (checks, lines, tier and why, never-auto-merge hits) and sets `factory/verify` by the v0.1 rule, both on the reviewed SHA, which the comment names. If the head moved or the slot was lost during the step, nothing is posted for the old head. It never merges the pull request.
- **Bounds.** A head must be 2 minutes old *(ours)*: 2 minutes since the service first saw that SHA as the head, kept in memory (the forge seam gives no push time; a restart restarts the wait). At most two attempts per head; a new push is a new head. An attempt is a run-less `verify` step row for (item, SHA); "has a brief" is a `session.review` row with outcome `posted` for that SHA. Each attempt counts in the daily run cap (v0.1: 10), through `countSessionVerifyStepsSince`; at the cap, session reviews wait (§12 call e).
- A waiting pull request gets no step, no comment and no `factory/verify` (attended invariant 2).

**3.4 "Needs you".** Session rows gain the state `waiting_slot` and, when a brief exists, its verdict and link. A second row kind, `session-review`, is the reviewer's row: it exists only for a slotted pull request whose brief is posted. The answer carries the lane's counts for the launcher's print. Rows add no notification (attended lane, "pull, not push"): the Slack notifier skips both row kinds.

**3.5 Run from a session head.** One rule, used by `accept` and `retry` when they create a run:
1. If the item has a session pull request (3.1), draft or ready, whose author is the requester, the run's `app_commit` is that head. Otherwise it is the default branch head, as in v0.1. The head SHA is read once: the same SHA is scanned in step 2 and stored.
2. **Refused, creating no run,** if the session diff against its merge base touches a forbidden path of v0.1 §7 step 4 (the App may not publish history that changes guardrails: inv 9), fails the hidden-text scan of §7 step 5, or cannot be read. The person merges that part themselves and repeats.
3. Publish is unchanged: the first step's parent is `app_commit`, the branch is a new `factory/<key>-<run>`, the tier is computed on the whole pull request diff.
   - No overlay here. A session head that is behind a `.claude/**` or `.mcp.json` change on the default branch fails the start with `preflight`, as v0.1 rules; the person rebases and retries.
   - `retry` on a `cancelled` item needs an accepted brief and an earlier run (a `kill` or a closed pull request). A declined or expired draft stays terminal: `refused`, rule `no-accepted-brief`.
4. The person closes their session pull request. Left open, it keeps its slot.

**3.6 Takeover.** `factory start <key>` when no local or remote `session/<key>` exists and the item's latest run is `failed` or `cancelled` with its branch still on the forge:
1. Live-run refusal first, as v0.1. It stops nothing.
2. `git fetch --no-tags --no-recurse-submodules` the run branch into `refs/asf/takeover/<key>`, and the default branch. No `factory/**` branch is created or checked out. The commit to open is the run's `headSha` from `status` (what the service last published). If the fetched head is another commit, the launcher prints both and stops; `--reviewed` (step 5) is the only way past. No merge base with the default branch: stop.
3. The check: `git diff --raw --no-renames --no-abbrev -z <merge base> <commit>` (paths and modes; no attribute, filter or external diff runs), with no working tree. A path hits if it is in security's never-auto-merge list (all six classes of `NEVER_AUTO_MERGE_PATHS`, dependency manifests and lockfiles included), an always-human path, or a forbidden class (`.gitmodules`; a gitlink, which is mode `160000` on either side). The list is `api`'s; the launcher holds none.
   - **Folded match.** The owner's disk may ignore case (macOS default), so `.Claude/settings.json` or `agents.md` load like the real names. `takeoverClass` matches the NFC-normalised, lower-cased path against the lower-cased lists. A path holding an invisible or bidirectional code point (`api/hidden-text.ts`) is a hit of class `instruction`. Two changed paths that fold to one name both hit.
   - **Imports.** An instruction file can pull other files in on open (`@path` in `CLAUDE.md`). The launcher reads every `instruction`-class file at `<commit>` with `git cat-file`, follows `@path` references inside the repo to depth 5, and a changed path in that set is an `instruction` hit. An unreadable file or a reference that leaves the repo is a hit (§12 call 9).
4. Hits: print `path  class` and the commit, exit 3, create nothing.
5. `--reviewed <commit>`: a full SHA, equal to or an ancestor of the fetched head, and a descendant of the merge base. The launcher prints the hits at that commit and opens exactly it, even if the branch has moved. The live-run refusal of step 1 still applies.
6. Open: worktree `../<repo>-<key>`, new branch `session/<key>` at the commit, then v0.1's step 5 unchanged. The launcher prints "close pull request #n" for the run's pull request.

An existing `session/<key>` is reused with no takeover, as in v0.1. To start from base instead, create that branch yourself first. If `session/<key>` exists and the item's latest run is `failed` or `cancelled` with a branch (a second takeover, after a hand-over), the launcher says so and names the fix: delete `session/<key>` locally and on the forge, then `start` again. The kit text says never to merge or check out a `factory/**` branch by hand: that skips the check.

## 4. Changes per package

Paths under `core/`. `mcp`, `sandbox-poc`, `harness-claude`, `forge-github` and `spec/schemas` do not change.

| Package | Change |
|---|---|
| `packages/api` | §5 |
| `packages/seams` | §5: two fake behaviours, two contract cases. `src/types.ts` unchanged |
| `packages/store` | Migration `migrations/20261201000000000_session_verify_steps.sql` (§6). `src/**`: `startStep` takes a `verify` step with no run and its head SHA; `listSessionVerifySteps`; `countSessionVerifyStepsSince`; `createRetryRun` from `cancelled` (accepted brief and an earlier run required); `acceptBrief` and `createRetryRun` write the new `run.created` fields |
| `packages/spec` | `src/subset-table.ts`: the `session` lane's `maxOpenPRs` moves from inert to enforced, checked against `ceilings.maxOpenPRs` in the guardrails layer |
| `packages/service` | New `src/session/**`: slot function, `SessionLane`, `Handover`, the session-review tick. `src/review/**`: the verify step behind the `Reviewer` contract. `src/intake/**`: `needsYou` rows; `accept` calls `Handover`. `src/run/**`: `retry` from `cancelled` through `Handover`; `forRunToken` for a run-less verify step; `overlayProtected` passed through `StepExecutor`; session verify steps in the daily cap and restart recovery. The overlay itself is built where v0.1 builds the checkout tar (`src/publish/**`, WP-13). `src/{wiring,loop}.ts`: register the module. No new config key: the launcher's warning keeps v0.1's constant 2 |
| `packages/launcher` | 3.6; the count print from `needsYou` |
| `packages/cli` | `start --reviewed`; exit code 3; `needs-you` renders the new states |
| `packages/slack` | Templates for `waiting_slot` and `session-review`; the notifier skips them |
| `packs/core` | Session kit text: plan first; one item, one branch, one worktree; "this branch came from a run" notice; how to hand over |
| `scripts/poc-setup.sh`, `README.md` | `--init-repo` asks the lane number (default 2); runbook for takeover and hand-over |
| `e2e` | §9 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive, checked against wave 0's `api` as built.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `ITEM_TRANSITIONS.cancelled = ['queued']` (`retry`); the "terminal" comments are corrected, `TERMINAL_ITEM_STATES` is unchanged. `HANDOVER_CHECKS = ['forbidden-path','hidden-text','unreadable']` |
| `paths.ts` | `REVIEW_SLOT_STATUS_CONTEXT = 'factory/review-slot'`. `sessionKeyOfBranch(branch): string \| null`. `takeoverClass(path): NeverAutoMergeClass \| 'always-human' \| ForbiddenClass \| null`, matching the folded path (3.6 step 3), and `takeoverHits(entries: { path, oldMode, newMode }[])`, which adds gitlinks and fold collisions. `matchGlob`, `forbiddenClass` and `neverAutoMergeClass` keep their v0.1 behaviour. `TAKEOVER_REF_PREFIX = 'refs/asf/takeover/'` |
| `events.ts` | `run.created` data gains `startFrom: 'base' \| 'session-head'` and `sessionPr: number \| null`. New `handover.refused {check, sessionPr, paths: count}`. New `session.review {prNumber, headSha, outcome: 'posted' \| 'failed' \| 'attempts-exhausted'}`. `START_CHECKS` unchanged |
| `actions.ts` | `SESSION_ROW_STATES` gains `waiting_slot`. **`needsYou`**: the `session-pr` row gains optional `slot {ahead, max}` and `reviewBrief {verdict, url}`; new row kind `session-review` (id `session-review:<app>:<number>`); the result gains `sessionLane: {app, max, held, waiting}[]` beside `openSessionPrs`. **`status`** (one item): `run` gains `headSha` (nullable, from `Run.headSha`) and `startFrom` (read from the run's `run.created` row; `base` when the row predates v0.2). **`accept`, `retry`**: `ApiError` code `refused` with rule `session-head-forbidden-path`, `session-head-hidden-text` or `session-head-unreadable` (`API_ERROR_CODES` is unchanged); `retry` takes a `cancelled` item, or refuses with rule `no-accepted-brief`. **`ConfigViewSchema`**: unchanged (`lanes.attended.maxOpenPRs` is already there). No new action; each door's action set is unchanged |
| `store.ts` | `startStep` input gains `commitSha?`. `listSessionVerifySteps(workItemId, commitSha)`. `countSessionVerifyStepsSince(since)` (run-less `verify` steps, for the daily cap). `acceptBrief` and `createRetryRun` inputs gain `startFrom`, `sessionPr` |
| `mcp.ts` | Comment only: `forRunToken` also serves a run-less `verify` step |

**`packages/service/src/context.ts`**
```ts
interface SessionLaneSnapshot { app: string; max: number; held: number; waiting: number;
  prs: { pr: Pr; itemKey: string|null; slot: 'held'|'waiting'; ahead: number }[] }
interface SessionLane { snapshot(app: string): Promise<SessionLaneSnapshot> }            // throws on unreadable data
interface Handover { resolveStart(i: { key: string; app: string; requesterId: number }):
  Promise<{ startFrom: 'base'|'session-head'; commit: string; sessionPr: number|null }> }  // throws HandoverRefused(check)
interface Reviewer { reviewHead(i: { workItemId: string; runId?: string; repo: Repo; pr: Pr; briefId: string }):
  Promise<{ posted: boolean; statusSet: 'success'|'failure'|null }> }
// StepExecutor.runStep: checkout gains `overlayProtected?: string[]`  (globs replaced from the protected head; run-less verify only)
// ServiceContext gains sessionLane, handover, reviewer
```

**`packages/seams/src/`**: `fake-claude.mjs` behaviours `edit:<path>` and `write-agents-md`; `FakeForge` scripts draft toggles and returns commit statuses from `checks`. `forgeContract` adds: a status set with `setStatus` is returned by `checks` for that SHA; `listOpenPRs` reports `draft` and `authorId` after a toggle.

## 6. Data model

One forward-only migration, plain SQL, `-- Up Migration` on line 1 and no other marker line (wave-0 gotcha):
```
20261201000000000_session_verify_steps.sql
  -- the v0.1 check is unnamed in the initial migration (PostgreSQL names it run_steps_check):
  -- a DO block finds it in pg_constraint by its definition, raises unless exactly one matches, and drops it.
  DO $$ … DROP CONSTRAINT <the "(kind = 'triage') = (run_id IS NULL)" check> … $$;
  ALTER TABLE run_steps ADD CONSTRAINT run_steps_runless
    CHECK (run_id IS NOT NULL OR kind = 'triage' OR (kind = 'verify' AND commit_sha IS NOT NULL)),
    ADD CONSTRAINT run_steps_triage_runless CHECK (kind <> 'triage' OR run_id IS NULL);
  CREATE INDEX run_steps_session_verify ON run_steps (work_item_id, commit_sha) WHERE run_id IS NULL AND kind = 'verify';
```
- No table, column or grant changes. The one-running-step index already covers session verify steps.
- Slots, counts and rows are never stored.
- Item `cancelled → queued` is a rule in `api`; the database has no transition constraint to change.

## 7. Safety invariants

Tests are named `inv-NN`; numbers continue v0.1 §13.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 18 | `factory start` never stops, resumes or writes to a run. It opens a `factory/**` branch only as a new branch and only after the takeover check (attended 1) | 3.6: fetch to a private ref; diff with no working tree; folded match; imports; refusal on a live run; `--reviewed` must be on the branch | Unit: one fixture per path class stops; `.Claude/settings.json`, `agents.md`, a gitlink and a file imported by `CLAUDE.md` each stop; a fetched head other than `headSha` stops; a commit not on the branch is refused; no `factory/**` ref or worktree exists after any outcome. E (s), (t) |
| 19 | A `session` pull request beyond the lane number gets no review brief and no reviewer row until one clears (attended 2) | 3.2, 3.3: the slot function gates the tick and the row | Unit: table of slot cases. E (u) |
| 20 | A handed-over run cannot publish a change to guardrails, and starts only from the requester's own head | 3.5: author and branch rule; forbidden-path and hidden-text scan of the session diff; refusal creates no run | Unit: one refusal per forbidden class; another author's or a fork's head is ignored. E (w) |
| 5 (extended) | A session head cannot steer the verify step | The protected overlay; `--setting-sources user`; verify has no write tool | Unit: a session change to `.claude/settings.json` is absent from the checkout and present in the diff |
| 8 (extended) | Session review is bounded | Two attempts per head; the daily cap; the one slot; the 2-minute rule | Unit; E (v) |
| 13 (extended) | A handed-over run reads the stored brief snapshot | `Handover` changes only `app_commit` | E (w) |
| 15 (extended) | Slot statuses and comments are fixed fields, masked | Templates in `session/`; the `review` module's stamp | Snapshot |
| 16 (extended) | Missing data fails closed | No slot, no run from a guessed base, no open on a failed fetch | Unit per reader |

**Accepted, not passed.** Code a run wrote outside the list still executes when the person or their agent runs it (attended lane, value 5). Text a run wrote in any file can still steer the person's agent when it reads that file later. `.envrc`, editor task files, git hook folders (`.husky/**`), `.gitattributes` and `.lfsconfig` are not in security's list (§12 call b).

## 8. Work packages

Rules as v0.1 §14. After wave A, a change to `api`, `seams`, `context.ts` or a migration is V2-0's own pull request, merged first. No dependency is added; manifests and the lockfile stay frozen.

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V2-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, and one new file `packages/store/src/session-verify-migration.test.ts` (Vitest collects only `src/**`; V2-1 owns it afterwards, as wave 0c did) | §5 and §6 | v0.1 done, every v0.1 test green | `tsc` passes across the workspace: new store methods get a throwing stub in `store/src` so wave B starts green. Contract suites pass on the fakes. The migration applies on `dev-pg` over a v0.1 database holding triage, build and verify step rows, and fails loudly if the old check is not found; the up-marker test passes. `takeoverClass` fixture table, with case, Unicode and gitlink rows. v0.1's `paths.test.ts` passes unchanged. Human-merged |
| **V2-1** Store | `packages/store/src/**` | §4 store row | V2-0 | A `verify` step with no run needs a head SHA; a `build` step with no run is refused; `retry` from `cancelled` creates one run, and is refused with no accepted brief or no earlier run; `countSessionVerifyStepsSince`; `run.created` carries `startFrom`. Own database per test file |
| **V2-2** Spec | `packages/spec/src/**` (not `generated/`) | Subset table and guardrails change | V2-0 | The unclassified-leaf test still passes. An `attended` lane number above the ceiling is refused with `file:line rule fix`. The v0.1 §9 example validates |
| **V2-3** Launcher | `packages/launcher/**` | 3.6 and the count print | V2-0 | Temp repos and a fake `claude`: inv-18 cases; clean diff opens the head and prints its SHA; `--reviewed` opens that commit though the branch moved; an existing `session/<key>` is reused, with the second-takeover hint; exit code 3 on hits; the warning starts at 2; v0.1's argv snapshot is unchanged. The launcher imports only `api` and runs `git` through `node:child_process` |
| **V2-4** Session lane | `packages/service/src/session/**` | Slot function, `SessionLane`, `Handover`, the tick, status and comment templates | V2-0 | On fakes, `Reviewer` stubbed: inv-19 and inv-20 tables; draft, merge and close each free a slot; a no-item pull request holds a slot and gets no step; two attempts per head, none before 2 minutes, none while checks are pending; a status is not rewritten when unchanged; no `attended` lane gives no slot; nothing while paused |
| **V2-5** Review | `packages/service/src/{review,gates}/**` | `Reviewer.reviewHead` from the v0.1 verify code; run pull requests call it too | V2-0 | Every v0.1 review test passes unchanged. With no `runId`: brief posted, `factory/verify` set by the same rule, no merge call ever made |
| **V2-6** Intake | `packages/service/src/intake/**` | 3.4 rows; `accept` through `Handover` | V2-0 | Rows for each state from a stubbed snapshot; `session-review` only when slotted and posted; names by read rights unchanged; a refused hand-over creates no run and logs `handover.refused` |
| **V2-7** Runs | `packages/service/src/{run,publish}/**` (`publish/**`: the checkout tar only) | `retry` from `cancelled` through `Handover`; overlay; `forRunToken` for a run-less verify step; cap and recovery for run-less verify steps | V2-0 | inv-5 overlay test, with a `.claude` file the protected head lacks; a run token of a run-less verify step reads a `VerifyInput`; a stale run-less `running` step is failed at restart; a session verify counts in the daily cap; every v0.1 publish test passes unchanged |
| **V2-8** Doors and pack | `packages/cli/**`, `packages/slack/**`, `packs/core/**` | §4 rows for the three | V2-0 | CLI against a stub server: flag, exit code, rendering. Slack: template snapshots hold only allowed fields; no post for a slot change. Pack lint passes |
| **V2-9** Wiring and e2e | `packages/service/src/{main,wiring,http,config,apply,health,loop}.ts`, `e2e/**` | Registration; §9 scenarios | V2-1 to V2-8 | Every v0.1 and v0.2 scenario green locally and in CI |
| **V2-10** Setup | `scripts/poc-setup.sh`, `README.md` | The lane-number prompt; runbook | V2-2 | `shellcheck`. `--no-github --no-slack` still runs clean twice |

| Wave | Who | Rule |
|---|---|---|
| A | V2-0 | Merged by the owner before wave B |
| B | V2-1 to V2-8, in parallel | Cross-module calls go through `context.ts`, stubbed in unit tests |
| C | V2-9, V2-10 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.2 |

## 9. Tests and end-to-end scenarios

Build rules are v0.1 §14 and §15, unchanged: Node 22, pnpm, PostgreSQL 16 binaries, no Docker daemon, no `sshd`. Store and e2e tests use `DATABASE_URL` or `core/scripts/dev-pg.sh`. GitHub is `FakeForge` or `nock`, `claude` is `fake-claude.mjs`, Slack is `FakeSlack`. Launcher tests use temp git repos. CI adds no job and no secret.

Scenarios added after v0.1's (a) to (r):
- **(s)** A run whose step writes `AGENTS.md` is killed. `start` prints the file and class, exits 3 and creates no branch or worktree. The same for a run that writes `docs/x.md` when the base `CLAUDE.md` holds `@docs/x.md`.
- **(t)** The same with `--reviewed <that commit>`, after a later commit was pushed to the run branch: `session/<key>` points at the reviewed commit only; a SHA not on the branch is refused.
- **(u)** Lane number 2, three ready session pull requests: two get a review brief and `factory/review-slot` success; the third has a pending status, no comment, no step row and no `session-review` row. The first is merged; the third gets its brief.
- **(v)** A draft never takes a slot; a second push gets a new brief; a third attempt on one head never runs; `pause` stops session reviews.
- **(w)** `kill`, session commits pushed, `retry`: the run's `app_commit` is the session head, its branch is new, its brief is the stored snapshot. With a `.github/**` change in the session diff, `retry` is refused and no run exists. `retry` on an item whose draft was never accepted is refused.
- **(x)** A session change to `.claude/settings.json`: the verify checkout holds the protected version; the brief lists the never-auto-merge hit.
- **(y)** Slack `needs-you` shows the waiting row; nothing is posted for it.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0, with the real VM, GitHub and `claude` (the roadmap's exit):
   - The takeover check stops on an `AGENTS.md` written in the sandbox, and `--reviewed` opens only the reviewed commit.
   - A ready `session` pull request beyond the lane number gets no review brief until one clears.
   - A run requested on an item with an open `session` pull request starts from that head.
3. The lane number in ring 0's `.factory/factory.yaml` was set through `--init-repo` or a merged pull request (decision 53).
4. The subset table shows no inert `session` leaf.

## 11. What stays manual

- Reading flagged files on the forge before `--reviewed`.
- Closing the superseded pull request after either handoff, and ending a live run with `kill` before a takeover.
- Deleting your old `session/<key>` branch before a second takeover of the same item. Never merging a `factory/**` branch into your own by hand.
- Rebasing a session branch that is behind a harness-config change before handing it over.
- Setting a pull request back to draft while you iterate: every push to a ready, slotted pull request costs one review step.
- Merging session pull requests (admin bypass, v0.1 §11).
- Saying what is done and what is next: a hand-over reuses the accepted brief, so notes go in the code or the pull request.
- Changing the lane number: a `.factory/` pull request the owner merges.

## 12. Choices taken and open calls

| # | Call | Taken |
|---|---|---|
| 1 | Decision 48 says "no new store or field", yet session review briefs need a step row | No table or column. One `CHECK` relaxed so a `verify` step may have no run; `commit_sha` holds the head |
| 2 | How a pull request maps to an item | Head branch `session/<key>` only |
| 3 | "Oldest first" with nothing stored | By pull request number. A low-numbered draft made ready can displace a slotted one, whose posted brief stays |
| 4 | When a slot clears | Merged, closed or back to draft. An approved, unmerged pull request still holds it |
| 5 | How a person "requests the item" again | `retry`, widened to `cancelled`. `accept` always starts a run, so attended-first work is `accept`, `kill`, `start` |
| 6 | Guardrail changes in a session head | Hand-over refused, never a silent start from base |
| 7 | The owner's pull requests with no item | They hold a slot and get no brief |
| 8 | No `attended` lane in `factory.yaml` | The number is 0: no slot, no brief (fail closed). The v0.1 example and `--init-repo` both set it |
| 9 | Files that load on open but are not in security's list by name | Folded names, and files an instruction file imports, are checked in the launcher. No new list: both derive from security's list |
| 10 | The own-count warning threshold | v0.1's constant 2 (the Solo default). No config key |

**For the owner, not decided here** (recommendation in italics):
- (a) A brief-revision action, so "update the brief, new accept" (attended lane, handoff step 1) can be built. *Yes, at v0.3 with the other door work; until then §11's note stands.*
- (b) Whether `.envrc`, editor task files (`.vscode/**`, `.idea/**`), git hook folders (`.husky/**`), `.gitattributes` and `.lfsconfig` join security's list, which the check then picks up unchanged. *Yes, before the ring 0 exit run: hook folders and `.lfsconfig` can act on the first commit or checkout, without the person running anything.*
- (c) An accept that starts no run. *No for v0.2; `accept`, `kill`, `start` works.*
- (d) v0.1's publish check (`forbiddenClass`, v0.1 §7 step 4) matches case-sensitively, so a run can publish `.Claude/settings.json`. Takeover folds case here, but the review brief and the tier do not. *Fold case in v0.1's `forbiddenClass` and `neverAutoMergeClass` too, as a v0.1 fix by the wave-0 owner; this plan leaves them unchanged.*
- (e) Session reviews share the daily run cap (10) and the owner's seat with unattended runs: many pushes to a ready pull request can use the cap up. *Keep the shared cap for v0.2 (one bound, already built); drafts cost nothing. Revisit if the cap is hit in ring 0.*
- (f) Slot order by pull request number lets an older draft, made ready, displace a slotted pull request (call 3). *Accept for one owner; at the first multi-person client, keep a slot while the head's `factory/review-slot` is `success`.*

## Review changes

Review of 2026-11-30 against the attended lane, security, decisions 48 to 57, the roadmap and the wave-0 code as built (`api`, `seams/src/types.ts`, the initial migration, `.build/notes`).

| Issue | Fix |
|---|---|
| **Blocker, safety.** The takeover match was case-sensitive; the owner's disk (macOS) is not. `.Claude/settings.json` or `agents.md` passed the check and loaded | 3.6 step 3: folded match (NFC, lower case), invisible characters and fold collisions hit; §5 `takeoverClass`; inv-18 and V2-0/V2-3 fixtures; §12 (d) for v0.1's publish check |
| **Blocker, safety.** A file imported by an existing `CLAUDE.md` (`@path`) loads on open but was not checked | 3.6 step 3 "Imports"; scenario (s); §12 call 9 |
| **Blocker, build.** A gitlink cannot be seen with `--name-only` | `git diff --raw`; `takeoverHits` takes modes |
| **Blocker, build.** The `CHECK` to drop has no name in the initial migration | §6: found by definition in a `DO` block, fails loudly; V2-0 acceptance |
| **Blocker, build.** `retry` from `cancelled` also reached declined and expired drafts, which have no accepted brief | 3.5: accepted brief and an earlier run required; rule `no-accepted-brief`; V2-1, scenario (w) |
| **Blocker, build.** Nothing fed a run-less verify step its input; the daily cap had no way to count such steps; the 2-minute rule had no clock source | `forRunToken` (V2-7, `mcp.ts` comment); `countSessionVerifyStepsSince`; first-seen time in memory |
| **Blocker, build.** The checkout tar is WP-13's (`publish/**`), which no v0.2 package owned; V2-0's migration test had no owned path | V2-7 owns the checkout tar; V2-0 owns one named test file |
| `status.run.headSha` was added with no use; a hand-pushed run branch opened unremarked | 3.6 step 2: the fetched head must equal `headSha`, else stop |
| "Error codes" were not `API_ERROR_CODES`; `ConfigViewSchema` already has `lanes.attended`; `sessionWarnFrom` was uncounted new surface | §5: rules under `refused`; `ConfigViewSchema` unchanged; key dropped, constant 2 |
| A session brief could be written before CI finished; the pending slot status could read as an unfinished check | 3.3 waits for checks; 3.2 ignores `factory/*` contexts |
| Lane number: "capped by" in 3.2, "refused" in V2-2; no rule for a missing lane | 3.2 step 2: refused at validation, minimum taken, missing lane is 0 |
| Overlay: files the protected head lacks; a stale session base on hand-over; status rewritten every tick; brief posted for a moved head | 3.3, 3.5 step 3, 3.2 step 4 |
| A second takeover after a hand-over silently reused the old branch | 3.6 last paragraph; §11 |
| The review budget's cost (shared daily cap), slot displacement, and hook and filter files were not put to the owner | §12 (b), (e), (f), with recommendations |

