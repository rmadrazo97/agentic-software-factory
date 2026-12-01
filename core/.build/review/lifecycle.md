# Lifecycle and state review (Factory Core PoC v0.1)

Scope: `packages/store/**` (with the migration), `service/src/{main,wiring,apply,health,loop}.ts`, `service/src/run/**`, `service/src/review/**`, `service/src/gates/**`, `packages/spec/src/**`. The plan's §6, §8, §9, §12, §13 and §14 were the reference.

How the findings were checked: the existing suites pass (store, run, review, gates, loop, apply: 210 tests; spec: 199 tests). I wrote six probe tests on dev-pg, using `run/testing/env.ts` and real Postgres. They live outside the repo, at `scratchpad/rv/lifecycle.test.ts`. Five of them reproduce M1 to M5 below; the sixth, P4, is the `kill --all` case of M1. Line numbers are approximate, because other agents were editing file headers during the review.

## Major

### M1. A `pause` or `kill --all` that lands during the start checks does not stop the build step (inv-16)
- **Where:** `run/worker.ts` `claimAndRun`/`start` (~L75–114, `moveRun` ~L141, `runStep` ~L174); `run/checks.ts` L36 (the paused check comes before the slow `gates.ciCheck`); `run/executor.ts` `inSlot` (it never checks `paused`); `run/control.ts` `pauseAll` (it cancels only runs that have a `LiveSteps` entry). The same pattern is in `review/poller.ts` `ciPhase`: it checks `paused()`, then `startVerify` does `mirror` and `readDiff` (network) before `runStep`.
- **Scenario:** a run is claimed and `runStartChecks` passes the paused check. While `ciCheck` waits on the forge, the owner runs `factory pause` or `kill --all`. `pauseAll` finds no live entry (the run is not registered yet), so it cancels nothing. The worker then moves the run to `running` and runs a full build step, which publishes. Probes P3 and P4 reproduce it: `kill --all` answers `{cancelled:[], killedLiveStep:false}`, and the run then ends `waiting (ci)` with a `build:ok` step.
- **Minimal fix:**
  1. In `Executor.inSlot`, after the live entry is registered and before `startStep`, re-read `factory_state.paused` and throw `StartRefused('paused')`. `pauseAll` sets the flag before it scans `live.all()`, so one of the two always sees the other.
  2. In the worker, do the `queued→running` move in the same transaction as `SELECT paused FROM factory_state FOR SHARE`, and leave the run queued when paused. `setPaused` already takes `FOR UPDATE` on that row.

### M2. One queued run with a stale model blocks the whole queue
- **Where:** `run/worker.ts` L33–39: `'model-not-allowed'` is in `GLOBAL_CHECKS`. `run/checks.ts` L47–48 bases that check on `run.modelTier` and `run.modelId`, which belong to one run, not to the factory.
- **Scenario:** the owner switches `runners.default.model` to a new tier and narrows `ceilings.models`. The oldest queued run, accepted before the switch, is claimed first on every tick. It is refused with `model-not-allowed`, and `break` ends the tick, so every newer run stays `queued` forever. Probe P1: run A has a stale `model_id`, and run B stays `queued` after the tick.
- **Minimal fix:** remove `'model-not-allowed'` from `GLOBAL_CHECKS`. Better still, make it `fatal` (fail the run with `preflight`): a run's tier and model are frozen at accept, so the check can never pass later.

### M3. `maxOpenPRs` is counted per app and only over live runs, not over the lane's open pull requests
- **Where:** `store/src/runs.ts` `countOpenRunPrs` (~L272: `WHERE app = $1 … state IN ('running','waiting')`); `run/checks.ts` L59.
- **Scenario 1:** the lane `development` has `maxOpenPRs: 1` and two apps. A run on `my-app` is waiting with a PR open, yet a queued run on `other-app` starts and opens a second PR. Probe P2: B is `waiting` with PR #2. The lane budget is multiplied by the number of apps.
- **Scenario 2:** every `failed` run (`limit`, `checks`, `interrupted`, `harness` after publish) and every `cancelled (expired)` run leaves its PR open. The Forge seam has no close, yet those PRs are never counted. A `retry` then opens another PR on a new branch.
- **Minimal fix:** count by lane. In v0.1 there is one request lane, so drop `app = $1` or filter `lane = 'development'`. Count open PRs, not live runs: use `forge.listOpenPRs` filtered to `factory/**` branches, or add `failed`/`cancelled` runs whose PR is still open (a `pr_closed` flag the poller sets).

### M4. A VM that does not answer at start-up refuses the whole service and skips restart recovery
- **Where:** `run/index.ts` `recover` (~L99–108: `await ctx.sandbox.list()` is outside any `try`); `main.ts` start loop (`for (const m of modules) await m.start?.(ctx)`, not caught). `PocVmSandbox.list` throws `SandboxError` when ssh fails.
- **Scenario:** after a laptop reboot the service starts before the Lima VM. `list()` throws, so `startService` rejects with a plain error (`start refused (unknown)`), not a `ServiceStartError`. `failInterrupted` never runs, so `running` runs from before stay `running`. This contradicts the `main.ts` header, which says the service starts and shows the VM failure in `status`. Probe P5: `module.start` throws.
- **Minimal fix:** in `recover`, wrap `list()` and `destroy` in `try/catch` (log `run.recover_list_failed`) and always run `ctx.store.failInterrupted`. The next `create` already refuses on a leftover sandbox.

### M5. One failed `finishStep` wedges the factory until a restart and fails other runs
- **Where:** `run/executor.ts` `endStep` (~L300–305: it logs `run.finish_step_failed` and goes on); the migration's `run_steps_one_running` unique index; `run/worker.ts` L79 (`if (await getRunningStep()) return;`, which logs nothing).
- **Scenario:** a Postgres blip during `finishStep` leaves the step row `running`.
  - The worker then skips every tick without a log line.
  - Every later `startStep` hits the unique index (`StoreConflictError('unique')`). The review module's `runStep` maps that to `refused/sandbox` and fails each run that reaches verify or fix. Triage fails the same way.
  - Probe P6: run B stays `queued`, an orphaned `build` step stays `running`, and the only signal is one error log line.
- **Minimal fix:** retry `finishStep` a few times. At the start of every worker tick, fail any `running` step that has no `LiveSteps` entry, as start-up recovery does in-process.

## Minor

### m1. `kill` and expiry do not stop forge side effects that are already under way
- **Where:** `review/merge.ts` `tryMerge` (~L36–73: `forge.merge` runs without re-reading the run; `finishMerged` swallows the conflict); `run/worker.ts` and `review/fix.ts` publish after the step returns, without re-checking the run.
- **Scenario:** the poller reads `waiting (review)`, and a `kill <key>` lands while `getPR`, `checks` and `reviews` are in flight. The run is cancelled, then the forge merges. GitHub shows the PR merged, but the item reads `cancelled (killed)`. The same happens when a kill arrives between the end of a step and its publish: the PR is pushed after the kill.
- **Minimal fix:** right before `forge.merge` and `publisher.publishStep`, re-read the run (or lock it) and require `waiting` or `running`. If the move after a merge fails, log `merge.decision` with a distinct check code instead of swallowing it.

### m2. Restoring the last good `.factory/` is tried once per process
- **Where:** `apply.ts` ~L128–130: `restored = true` is set before `restoreApplied`, which swallows its errors.
- **Scenario:** a restart with a bad head and a transient mirror or forge error during the restore. The factory runs with no config, so nothing starts, until a new good commit lands. The last good version is lost for the life of the process.
- **Minimal fix:** set `restored` only when the restore succeeds, or retry it on later refreshes while `current === null`.

### m3. The CI wait never expires
- **Where:** `review/poller.ts` `pollRun` (~L58: the expiry applies only to `waitKind === 'review'`; a missing `prNumber` or `headSha` only logs `review.run_unreadable`).
- **Scenario:** a third-party check stays `pending` forever, or the publisher failed to record the PR number. The run waits on CI forever and keeps a lane slot.
- **Minimal fix:** give `waiting (ci)` a deadline too (for example 14 days, or `NO_CHECKS_GRACE_MS` multiplied), and cancel with `expired`.

### m4. A merge with no CI checks at all is allowed
- **Where:** `review/merge.ts` L27 (`s === 'green' || s === 'none'`).
- **Problem:** plan §12 says to merge only "with checks green", and `ciGreen` itself says "no checks is never green". The tests pin this on purpose, but it departs from the plan's text. Record it as a decision, or require `green`.

### m5. The CI credential check cache ignores a root or `docs/` CODEOWNERS
- **Where:** `gates/gates.ts` (cache key: the `.github` tree SHA); `gates/codeowners.ts` reads `CODEOWNERS` and `docs/CODEOWNERS` as well.
- **Scenario:** the owner's `* @owner` line is removed from a root `CODEOWNERS`. The `.github` tree does not change, so a cached `pass` stands for up to an hour.
- **Minimal fix:** key the cache by the `.github` tree plus the blob SHAs of the CODEOWNERS paths, or by the head commit.

### m6. The wall clock under-counts
- **Where:** `run/executor.ts` `endStep` (adds `wallMs` outside the step's transaction and swallows errors); `store/src/steps.ts` `failRunningSteps` (computes the step's wall time but never adds it to `runs.wall_ms`).
- **Scenario:** a verify or fix step is interrupted by a restart or by a failed `updateRun`. Its time is lost, so the run gets more than `timeoutMinutes` in total.
- **Minimal fix:** add `wall_ms` and `turns` to `runs` inside `finishStepIn`, in the same transaction, and in recovery too.

### m7. Run text retention
- **Where:** `deleteExpiredTexts` exists but nothing calls it. `review/fix.ts` L72 and L145 and `review/verify.ts` L100 store text with `putText` and throw away the ID, leaving unreferenced rows.
- **Minimal fix:** call `deleteExpiredTexts` from a tick. Either keep the IDs, or stop storing text nobody can reach.

### m8. Own claim lease after a restart
- **Where:** `store/src/runs.ts` `claimNextRun`.
- **Scenario:** a crash between claim and start. The restarted process, with the same `workerId`, cannot reclaim the run until its 5-minute lease ends.
- **Minimal fix:** in `recover`, release the claims held by `ctx.config.workerId` on `queued` runs.

## Checked and found sound
- **Queue claim:** `FOR UPDATE SKIP LOCKED` with the WHERE clause re-checked.
- **One live run per item:** the partial unique index.
- **Atomic moves:** every state move writes its `run_log` row in the same transaction; `run_log` is append-only by grant and trigger.
- **Brief accept:** done under the item lock with a version, hash and expiry check.
- **Draft expiry:** draft only and `triaged` only, done atomically.
- **Review-wait expiry:** set to 14 days at verify, cleared on every move.
- **Merge conditions:** only on the configured owner's latest review, approved on the PR head, passed as the forge's expected head. A moved head goes back to CI and verify first.
- **Fix budget:** capped at 2 by code and by a `CHECK` constraint.
- **Tier function:** never weaker than the rules. Missing data, no policy, no checks, a truncated diff, never-auto-merge paths and `areas` caps all give full review, and the merge-base Policy is combined as the stricter of the two.
- **Apply:** a bad commit keeps the current version; tier IDs are write-once in both spec and store.
- **Subset layer:** every leaf is classified, `minItems` on lane triggers blocks the "other lane" gap, and the guardrails require a Policy entry for each app.

## Fixes

Fix round on 2026-12-01. Every major and minor finding is fixed; no invariant was weakened. The probes P1–P6 are now regression tests in the owning packages: `service/src/run/lifecycle.test.ts` (M1–M5, m1, m7, m8), `service/src/review/lifecycle.test.ts` (M1 for fix and verify, m1, m3, m4, m6), `store/src/recovery.test.ts` (the store side of M1, M3, M5, m1, m3, m6, m8), plus `gates/ci-check.test.ts` (m5) and `apply.test.ts` (m2). Checks run: store 88 tests and service 430+ tests on dev-pg, `tsc -b` for the workspace, Biome on the changed files, dependency-cruiser (clean). The e2e suite passes except the Slack scenarios (o–r), which fail on a missing Slack token file that belongs to another fix agent's work.

- **M1 (pause or `kill --all` during the start checks).** Three layers.
  1. The worker's `queued → running` move passes the new `RunMove.unlessPaused`. The store reads `factory_state.paused` `FOR SHARE` in the move's transaction, so `setPaused` (which takes `FOR UPDATE`) commits strictly before the move (the move is refused, the run stays queued, the claim is released) or after it.
  2. `Executor.inSlot` re-reads the flag after the live entry is registered and before `startStep`, for every run step, and throws the new `StepPaused`. Since `pauseAll` sets the flag before it scans the live entries, either the scan sees the entry or the read sees the flag. The review module's fix move uses `unlessPaused` too. A verify refused as paused leaves its run waiting, and it is verified after `resume`. A build or fix whose run had already turned `running` ends `failed (interrupted)`, as after a restart, because no `running → queued` move exists.
  3. `pauseAll(killLive)` also cancels every run in state `running` (live means `running`, §12), not only the runs that have a live entry. So `kill --all` lists and cancels a run that is between its move and its step.
  - Decision: triage is not refused by the executor's pause check. Intake checks the flag before it starts, and `StartRefused`'s check union is used by intake's exhaustive map.
- **M2.** `model-not-allowed` (a tier outside the ceilings, or a changed model ID) is now fatal for the run: it fails with `preflight`, and `retry` makes a run on the current model. It is no longer in `GLOBAL_CHECKS`. `lane-full` is now in `GLOBAL_CHECKS`, because v0.1 has one request lane.
- **M3.** The start check now counts the lane, not the app. It takes the union of two sets: the lane's `running` and `waiting` runs that have a PR (any app), and every open PR whose head is a `factory/**` branch on the apps' repos (`forge.listOpenPRs`). The second set counts the PRs that failed, expired and killed runs leave open. A repo that cannot be read refuses the start with `lane-full` / `lane-unreadable` (fail closed). `Store.countOpenRunPrs` now takes a lane.
- **M4.** `recover` catches a failing `sandbox.list()`, logs `run.recover_list_failed`, and always runs `failInterrupted`. `startService` wraps each module's `start` hook, so a store failure during recovery refuses the start with a typed `ServiceStartError('modules')`.
- **M5.**
  - `finishStep` is retried (100 ms, 500 ms, 2 s by default) for anything but a `StoreConflictError`.
  - A `running` step row that no live executor owns is ended by the new `Store.failOrphanStep`, which records its wall time since start, and the reap is logged `run.orphan_step_failed`. The reap happens in two places: in the executor, inside the slot before every `startStep` (this covers triage, verify and fix), and on every worker tick (`Executor.reapOrphanStep`). The worker tick takes the slot without waiting and touches nothing while a step of this process is live.
- **m1.**
  - The worker and the fix step re-read the run right before `publishStep` and publish nothing unless it is still `running`. Verify re-reads before the status, comment and tier.
  - `tryMerge` now runs in a `store.tx` that holds the new `Store.lockRun` (`FOR UPDATE`) across `forge.merge` and records the merge in the same transaction. A kill or expiry that landed earlier is seen, and nothing is merged. One that lands during the merge waits for the lock, then finds the run `done`.
  - `finishMerged` logs `merge.record_failed` instead of swallowing a conflict.
- **m2.** `restored` is set only when the restore gave a final answer (it restored the config, or validation refused it). A failed mirror read is tried again on the next refresh while no config is current.
- **m3.** Every wait now needs a deadline. The store refuses a `waiting` move without `expiresAt`, and the migration (fixed in place; v0.1 is unreleased) has `CHECK (wait_kind IS NULL OR expires_at IS NOT NULL)`. The new `CI_WAIT_EXPIRY_DAYS` is 14; the worker, fix and head-moved paths set it. The poller expires both kinds of wait before it reads anything, so a stuck `pending` check or an unreadable PR ends `cancelled (expired)`.
- **m4.** Decision: follow §12 to the letter. `checksAllowMerge` now requires green (at least one check, none pending or failed). A repo with no CI is never merged by the service. The owner merges it by hand after full review, and the poller records that merge.
- **m5.** The cache key is now a SHA-256 over the `.github` tree SHA and the blob SHAs of `CODEOWNERS` and `docs/CODEOWNERS` at the head. The key is stored in `app_checks.tree_sha`. The result and the `ci_check.result` event still carry the real `.github` tree SHA.
- **m6.** `finishStepIn` adds `wall_ms` and `turns` to the run in the step's transaction, and recovery and `failOrphanStep` add the wall time since start. The executor's separate `updateRun` is gone, and the review test executor no longer adds the time twice.
- **m7.** The run module's tick calls `deleteExpiredTexts` at most once an hour. The three `putText` calls whose IDs were thrown away (review text, fix report, review brief) are removed. That text is posted to the PR anyway, and the review text reaches the agent only through `get_step_input`.
- **m8.** `recover` calls the new `Store.releaseClaims(workerId)`, so this worker's claims on `queued` runs are claimable at once after a restart.
