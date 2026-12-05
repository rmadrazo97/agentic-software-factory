# AU-12 (`flow`, agent F): fast digest, the door.auth race, conflict fixes, one app's runs at once

Branch `worktree-agent-a9cc87c915fbc25e3`, on `claude/upbeat-clarke-9lexc9`. No migration was needed.

## 1. `/v1/digest` is fast (#22, #21)

**Cause.** Two things, measured on the real store with 45 changes (requests through accept, build, publish, review and merge) and 5,000 unrelated log rows:

- The store was read once per item and once per run: 238 queries.
- The forge was read one call after another. Each head's checks were read twice (number 8 and the heartbeat block), and the app's mirror was fetched twice. That made about 120 sequential round trips on GitHub, which is the 5 to 10 s in #22.

**Built.**
- `store/src/batch.ts`: `getRuns`, `getWorkItems` and `listLogMany` (one query for many IDs, at most 1000). They are in `StoreQueries`, fenced `AU-12`.
- `service/src/observe/digest-reads.ts`:
  - **Batching store.** A digest build's reads of a run, an item or a first log page by ID are grouped into one query per event-loop turn and remembered for that build. If a batch fails, every read in it fails; nothing is read as null.
  - **Forge cache.** Read-only forge calls (`checks`, `reviewEvents`, `mirror`, `defaultBranch`, `readProtected`, `codeowners`, `teams`) are remembered for 5 minutes from the build's start, with at most 6 in flight. A failed read is never remembered. A new mirror fetch drops that repo's remembered default branch.
- `digest.ts`, `digest-health.ts`, `digest-launch.ts`, `digest-merge-auto.ts` and `value/facts.ts` make their independent reads at once (`Promise.all`, results kept in order). Each part fails exactly as it did before.

**Result.** 22 or 23 store queries, whatever the number of items. Each head's checks and each pull request's review events are read once, and the mirror is fetched once. The build takes 170 to 250 ms on dev-pg on a loaded 4-CPU box; before, it took 350 ms with a forge that answers at once. A second build within 5 minutes makes no forge reads.

**Tests.**
- `observe/digest-speed.test.ts` (DB). No per-ID store reads, at most 25 queries at 15 and at 45 changes, forge reads counted, under 3 s. A forge with 20 ms latency has at most 6 reads in flight. The second build makes no forge read and returns an equal view; after the window, the forge is read again.
- `observe/digest-reads.test.ts`: the cache and batch rules.
- `store/src/batch.test.ts`: the batched reads give the same rows as the one-ID reads.

## 2. The flaky `door.auth` test (#15)

**Race.** In `service/src/door-auth-log.ts`, a refusal of a second outcome arriving while another outcome's insert was in flight queued its first row. Refusals that came before that row was written were added to it, so the row read 2 or 3 instead of 1.

**Fix.** A row's count is fixed when it is queued (`Due {outcome, count}`). Later refusals go to the next window's held count. A failed write puts its count back. `settled()` waits for the queue and any write in flight.

**Proof.**
- `door-auth-log.test.ts` has a new test that holds an insert in flight. It failed before the fix and passes after.
- The `main.test.ts` test failed 26 times in 50 repeats before the fix and passed 50 of 50 after.
- The `main.test.ts` helpers now page the log (`afterId`), where before they read only the first 1000 rows. The test itself is unchanged. One existing test's assertion was tightened, not loosened: both rows must be exactly 1.

## 3. Conflict fixes (always on, plan row AU-12)

**What happens.** When `pr.mergeable === false` (GitHub's "dirty"), the poller calls `review/conflict.ts` `conflictPhase` instead of the checks, verify or review phases. The hook is one fenced block in `poller.ts`.

- **The step.** The service makes the merge in the mirror with `publish/merge.ts` `prepareMerge` (`git merge-tree --write-tree`). The commit's parents are the head, then the base. Its author, dates and message are fixed, so the commit is deterministic. The conflict markers stay in the files. One `fix` step is checked out at that commit, with `FixInput.conflict {baseSha, paths}`. The kit's `fix.md` has one new line for it: resolve keeping both sides' intent, remove every marker, run the app's checks, never weaken a check.
- **The publish** (`PublishExtras.merge`, fenced in `publisher.ts`):
  - The publisher makes the merge again in its own scratch repo from the head and the base, and refuses any other commit (`parent-missing`).
  - It reads the worktree against the merge. A marker left in a conflicted file is refused as `conflict-unresolved`, a new `PublishCheck` that maps to `checks`.
  - It pushes a merge commit (the head, then the base): a fast-forward of the head.
- **Budget.**
  - The budget is `CONFLICT_STEPS_DEFAULT = 1` per run. The count is the run's log: `fix.started {cause: 'conflict', conflictSteps}`, less `fix.lost {cause: 'conflict'}`.
  - `run.fixSteps` (the checks and review budget) is never touched, so agent C's split of that budget merges cleanly. The change in C's files is the fenced hook in `poller.ts` only; `rules.ts` and `fix.ts` are untouched.
  - `worker.ts` `fixLost` is fenced: it does not decrement `fixSteps` for a lost conflict fix.
- **Hand-over.**
  - These cases write one `conflict.needs_you {headSha, baseSha, why, conflictSteps}` row per head: the budget is spent or the run's time is gone (`budget`), the step fails or its publish is refused (`step-failed`), markers are left (`unresolved`), or the merge cannot be made (`unreadable`).
  - The run keeps waiting (`waiting (ci)`) and is never failed for it. The needs-you answer gives the `run-pr` row `needs: 'conflict'`. With no tier yet, the row is listed as full review. The CLI and Slack show "needs you: conflict (merge the base branch and push)".
  - The owner's push moves the head, and the run carries on from it.
- **Unchanged.**
  - Paused, an app kill, or the accountable person's level gone: nothing starts, as for a checks or review fix.
  - `mergeable: null` (GitHub still computing) is not a conflict.

**Tests.**
- `review/conflict.test.ts` (DB, a real git conflict on FakeForge, 6 tests):
  - the step's input, checkout and merge parents;
  - `fixSteps` is untouched;
  - the budget of one gives one hand-over per head, and the needs-you row carries `needs: 'conflict'`;
  - the owner's push clears the row;
  - `step-failed` and `unresolved`;
  - the checks fix budget is separate;
  - pause, app kill and `null`;
  - a lost conflict fix is uncounted.
- `publish/merge.test.ts` (5 tests):
  - the checkout has markers and both sides, and denied paths are left out;
  - a resolution is pushed as a merge commit and the pull request is mergeable again;
  - markers are refused and nothing is pushed;
  - a forged merge commit is refused;
  - which lines count as markers.
- `cli/src/conflict-row.test.ts` and `slack/src/conflict-row.test.ts`: the row text.

## 4. One app's runs at once (`apps.<app>.maxParallelRuns`, switch)

- **Schema.** `factory.schema.json` `App.maxParallelRuns` is an integer of at least 1 (description fenced `AU-12`). Types are regenerated. The subset-table row `factory:spec.apps.*.maxParallelRuns` is `enforced`. `effective.ts` copies the field only when it is present. `EffectiveConfig.apps[n].maxParallelRuns?` is added.
- **The check.** In `run/checks.ts`, after the lane check: while the app has that many other runs `running` or `waiting` (any wait kind), the start is refused as the new start check `app-busy` (rule `app-parallel-runs`). The run stays queued.
  - `app-busy` is **not** a global check, so other apps' runs go on.
  - Onboarding runs are not limited.
- **Absent** means no check and no field. The X-1 default-install snapshot is unchanged.
- **Tests.**
  - `run/app-busy.test.ts`: absent, both start; with 1, the second waits and then starts.
  - `spec/src/max-parallel-runs.test.ts`: absent, valid, and `0`, `-1`, `1.5` and `'two'` refused with a named problem.
- **Docs.** `docs/getting-started/07-optional-modules.md` has a section fenced `AU-12` (switch on, check, off, plus the conflict fix).

## Interfaces other agents may use

- `StoreQueries.getRuns`, `getWorkItems`, `listLogMany`.
- `review/conflict-state.ts`: `conflictState(ctx, runId)` and `conflictNeedsYou(ctx, run)`, which read the log only.
- Events:
  - `fix.started.cause` adds `'conflict'` (+ `conflictSteps?`);
  - `fix.lost.cause?: 'conflict'`;
  - new `conflict.needs_you`;
  - new `PublishCheck` `conflict-unresolved`;
  - new `StartCheck` `app-busy`.
- `NeedsYouRow` `run-pr`: `needs?: 'conflict'`.
- `FixInput.conflict?`.
- `PublishExtras.merge?`.

## Open calls (safe default built)

1. **Conflict budget.** It is a constant (1); no policy key sets it. When C's `spec.fixSteps` lands, the owner may want a `conflict` entry beside `checks` and `review`.
2. **The merge commit is written into the mirror's object store** (no ref) so the step can be checked out from it. This departs from `git-objects.ts`'s "nothing is written into the mirror"; the mirror's refs are untouched, and the publisher never trusts the commit (it makes it again).
3. **Preflight with a merge.** Preflight compares the worktree's harness config with `run.appCommit`. A base that changed `.claude/**` or `.mcp.json` since then makes the conflict step refuse (`preflight`), and the run is handed over as `step-failed` (fail closed).
4. **The needs-you answer** now reads each open run's log once (for the conflict flag). The needs-you call takes about 0.9 s in the digest; that cost was not looked at.
5. **Console (#21)** is in `asf-gui`, out of scope here.
6. A conflicting pull request is not verified while it waits, so no CI runs on it; GitHub does not run `pull_request` workflows on a conflicting pull request anyway.

7. **X-1 snapshot (owner call, red).** `e2e/src/x1-default-install.test.ts` fails on two hashes, both from the always-on conflict cause and not from the switch:
   - **Served schemas.** The outputs of `digest`, `getStepInput`, `needsYou` and `status` changed: new log event `conflict.needs_you`, `fix.started` cause `conflict`, check codes `conflict-unresolved` and `app-busy`, `FixInput.conflict`, and the `run-pr` field `needs`.
   - **Kit text.** `kitText.fix` changed: one new line in `kit/fix.md`.
   - **What I did.** My attempt to re-record the snapshot was refused by the permission classifier, so I left it as it is.
   - **What the owner can do.** Re-record it once for the wave (as v1.x wave 1 did for enum growth). Or decide that the conflict cause must not touch served schemas; that means dropping the `needs: conflict` row field and the new events, which the task asked for.

## Gate (after merging `claude/upbeat-clarke-9lexc9` at 939305e)

- `pnpm run check`: passes (build, Biome, lint-sh, depcruise with no violations, licence gate).
- Full vitest under dev-pg: 10,455 passed, 67 failed, 41 skipped (595 files). The failures were:
  - two X-1 snapshot hashes (open call 7);
  - 5 s timeouts and `EADDRINUSE` on fixed e2e ports, because five agents share 4 CPUs (load average 15 to 35).
- Every other failed file, rerun one at a time with a longer timeout, passes:
  - service and e2e: 31 files;
  - seat-box, ask, proxy, pack-core and launcher: 971 tests;
  - the Presidio e2e file also failed on a port clash the first time, and passed when rerun.
- Seat e2e: 179 passed, 27 failed, 2 skipped (76 files). The failures were the two X-1 hashes, plus timeouts and port clashes. Rerun one at a time, the other 18 files pass (43 tests, then the last 2 files on a second try).
- Kit tests (`node --test ../packs/kit/test/*.test.mjs`): 118 passed, 2 skipped.
- Fixed during the gate: the digest's per-build context was a `Proxy`, which breaks on the frozen `ServiceContext` that `main.ts` builds. It is now a copy of the context's property descriptors.
