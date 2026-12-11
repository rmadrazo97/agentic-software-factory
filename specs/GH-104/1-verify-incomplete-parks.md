# Park the run in full review when verify stops at its turn or time limit

## Goal

A verify step that runs out of turns or time without returning a review brief must no longer fail a run whose build finished and whose CI passed. The run keeps its pull request, the item is parked in review with tier `full-review`, and both the pull request and the item status say verify was incomplete and why, so the owner can review by hand. Factory operators and pull request owners stop losing finished work (the GH-92 case: verify ended `max-turns` after 31 turns, the run failed `harness` with check `no-report`, and a 20-minute retry was needed).

Implement as specified in `specs/GH-104/1-verify-incomplete-parks.md`.

## Today

- `core/packages/service/src/review/poller.ts` (`ciPhase`) calls `startVerify` once CI on the head has finished and is not red.
- `core/packages/service/src/review/verify.ts` (`startVerify`):
  - before the step, `budgetLeftMs(run, timeoutMinutes)` (`review/steps.ts`: the timeout minus the run's summed `wallMs`) at or below 0 fails the run `limit` and runs no step (verify.ts:310-313);
  - after the step, `result.timedOut` fails the run with reason `limit` and leaves `factory/verify` unset;
  - no review brief that parses fails the run `harness` with check `no-report` (no structured output) or `report-parse` (output that does not match `ReviewBriefSchema`);
  - a parsed review brief sets `factory/verify`, chooses the tier, posts the stamped review comment and moves the run to `waiting`/`review` and the item `running` to `in_review`.
- The same `budgetLeftMs` gates the other steps a run in review can take: a fix (`review/fix.ts:99-100`, no budget fails the run `limit`), a conflict fix (`review/conflict.ts:108`, no budget hands the pull request to a person with `conflict.needs_you`, why `budget`, and does not fail the run) and the review agent (`review/agent.ts:212`, no budget logs no verdict and goes on to the merge check).
- A fix that starts moves the run `waiting` to `running` and nulls its tier in one transaction (`fix.ts`, the `fix.started` row); its own push moves the run back to `waiting`/`ci` directly, not through `headMoved`. `headMoved` (`poller.ts`) handles a push by someone else.
- A step the run's call or dollar cap ends (`run-cap`, `call-cap`) returns `timedOut: true` too (`run/executor.ts:1021-1025`), so to `startVerify` a cap stop looks like a time-limit stop.
- The harness reports a turn-limit stop as `result.result.errorCode === 'max-turns'` (`HarnessErrorCode` in `core/packages/seams/src/types.ts`).
- Tests: `core/packages/service/src/review/poller.test.ts` asserts today that a verify `timedOut` run fails `limit` with `factory/verify` unset, and that a run with no wall-clock budget left fails `limit` and starts nothing.
- Status: `core/packages/service/src/run/status.ts` builds the item row and run view from the run (`tier`, `reason`, `waitKind`, ...); run fields come from `core/packages/api/src/store.ts` (`Run`, `RunPatch`) and the store package (`core/packages/store`).
- Tracker status comments: for a run in its review wait, `updateOf` in `core/packages/service/src/items/updates.ts` holds the "needs you" comment while `tierReportPending` (updates.ts:744) finds a `tier.chosen` row with no `automerge.report` (at `tier`) after it, for up to `TIER_REPORT_GRACE_MS` (10 minutes). It is called at updates.ts:566 (the review wait) and 607 (`review.agent` stuck rows).

## Change

1. New run fields (one store migration, nullable columns):
   - `verifyIncomplete: 'max-turns' | 'time-limit' | null` (`runs.verify_incomplete`, limited to the two causes);
   - `budgetFromMs: number | null` (`runs.budget_from_ms`, a non-negative integer): the run's `wallMs` at which an owner action restarted the run's time budget.
2. `budgetLeftMs(run, timeoutMinutes)` in `review/steps.ts` becomes `timeoutMinutes * 60_000 - (run.wallMs - (run.budgetFromMs ?? 0))`. With `budgetFromMs` null it is exactly today's value. Every caller (verify, fix, conflict, review agent) uses it unchanged.
3. In `startVerify`, the pre-step budget check (verify.ts:310-313) no longer fails the run: with no budget left it runs no step and, if the run is still `waiting` (`runIs(ctx, run.id, 'waiting')`, the same re-read the after-step path makes at verify.ts:349; otherwise it returns `NOT_REVIEWED` with no status or comment), parks the run as an incomplete verify with cause `time-limit` on the current head (item 6 below) and returns `{ posted, statusSet, verdict: null }`. This covers a run that used its time before verify, and a run parked at its time limit whose head then moved.
4. After the step ran, after the existing `paused`, `deferred`, `refused`, `killed` and "run still waiting" checks:
   - Parse the report first. A valid review brief is handled exactly as today, whatever `timedOut` or `errorCode` say.
   - With no valid review brief: `result.timedOut` is an incomplete verify with cause `time-limit` (this includes a step ended by the run's call or dollar cap, which the executor reports as `timedOut`; no separate cause is added); `result.result.errorCode === 'max-turns'` is an incomplete verify with cause `max-turns`; anything else fails the run as today (`harness`, `no-report` or `report-parse`).
5. A valid report also clears both new fields: the transaction that records the report's tier sets `verifyIncomplete` and `budgetFromMs` to null.
6. An incomplete verify parks the run instead of failing it, in this order:
   - sets `factory/verify` on the head to `failure` with the description `Verify incomplete (max-turns): review by hand` or `Verify incomplete (time limit): review by hand`;
   - posts one stamped pull request comment (`postStampedComment`, purpose `verify-incomplete`, the run and head) saying verify did not finish, the cause in plain words, that the change was built and CI passed, and that the owner should review it by hand. Fixed text only, nothing from the step's output. The comment is posted before the transaction below, so a park redone after a crash finds its own stamp and posts nothing twice;
   - in one store transaction: appends log row `verify.incomplete` with `{ cause: 'max-turns' | 'time-limit', headSha }`, appends `tier.chosen` with `{ tier: 'full-review', reasons: ['verify-incomplete'] }`, sets the run's tier to `full-review` and `verifyIncomplete` to the cause, and moves the run `waiting` to `waiting` with `waitKind: 'review'` (same review expiry as today) and the item `running` to `in_review`;
   - stores no auto-merge report (the report is report-only, and tier `full-review` already means the service never merges the head without the owner's approval);
   - returns `{ posted, statusSet, verdict: null }`.
7. Later steps on a parked run (the run is `waiting`/`review` with `verifyIncomplete` set):
   - **Head moved** (someone else pushed; `headMoved` in `poller.ts`): the existing transaction also sets `verifyIncomplete` to null on any run. It sets `budgetFromMs` to null only on a run in its review wait (`waitKind: 'review'`, the case where it moves the run back to CI). A run waiting on CI (`waitKind: 'ci'`) keeps `budgetFromMs`: that covers a run whose owner-requested fix pushed and a run retried from verify (spec 3), so the head that replaces it is verified under the budget the owner granted. The new head is checked and verified as today with what is left of the run's budget; with none left, item 3 parks it again (cause `time-limit`) on the new head, with a new comment (the stamp names the new head). It never fails `limit`.
   - **Owner requests changes** (`reviewPhase` starts a fix with `cause: 'review'` and the owner's `review`): in `startFix`, before the budget check at fix.ts:99, a run with `verifyIncomplete` set gets a fresh time budget: the check uses `budgetFromMs = run.wallMs`, and the `fix.started` transaction stores `budgetFromMs = run.wallMs` and sets `verifyIncomplete` to null (beside the tier it already nulls). The fix-step count budget (`fitsBudget`, checked first) is unchanged. The fix's own push keeps `budgetFromMs`, so the fixed head is verified under the same fresh budget; that verify's report clears it (item 5). A fix the review agent asks for (`agentText`) gets no fresh budget.
   - **Any fix that starts** (checks, review, the review agent's request, or a conflict fix): the transaction that already nulls the tier (the `fix.started` row in `fix.ts`, and the same row with cause `conflict` in `conflict.ts`) also sets `verifyIncomplete` to null, since the head it judged is being replaced. Only the owner's review restarts the budget (above).
   - **Conflict fix** (`conflictPhase`): otherwise unchanged. With no budget left it already hands the pull request to a person (`conflict.needs_you`, why `budget`) and the run stays parked; it does not fail.
   - **Review agent** (`reviewAgentPhase`, with `policy.reviewAgent` on): unchanged. With budget left it may review the head as on any `full-review` run; with none it logs no verdict and goes on to the merge check, which never auto-merges tier `full-review`. If it asks for changes on a parked run and no time is left for the fix, `startFix` starts nothing and calls `onNotStarted('budget')` (as it does today when the fix-step count is used), instead of failing `limit` at fix.ts:100; the run stays parked for the owner.
8. Tracker status: the park's move to the review wait writes the usual `run.transition` row (`to: 'waiting'`, `waitKind: 'review'`), which is what `updateOf` turns into the review wait's "needs you" comment (updates.ts:552-572). `tierReportPending` takes the run (`Pick<Run, 'id' | 'verifyIncomplete'>`) instead of its ID and returns false at once when `verifyIncomplete` is set, so the review wait's "needs you" comment (updates.ts:566) and a stuck `review.agent` comment (updates.ts:607) are not held for `TIER_REPORT_GRACE_MS` waiting for a report that never comes. The merge path (`review/merge-path.ts`) then reads `person` with why `manual` when auto-merge is off, or `not-lowest-tier` (tier `full-review`) when it is on, as for any `full-review` run.
9. Item status: the status item row and run view (`run/status.ts`, the `status` action output in `core/packages/api/src/actions.ts`) carry `verifyIncomplete: 'max-turns' | 'time-limit' | null`; the CLI status line (`core/packages/cli/src/render.ts`) shows `verify incomplete (max-turns)` or `verify incomplete (time limit)` when set.

Likely files: `review/verify.ts`, `review/steps.ts` (`budgetLeftMs`), `review/fix.ts`, `review/conflict.ts`, `review/poller.ts`, `review/render.ts` (comment text), `items/updates.ts` (`tierReportPending`), `api/src/states.ts` (`TIER_REASONS` gains `verify-incomplete`), `api/src/events.ts` (`verify.incomplete` row schema), `api/src/store.ts` (`Run.verifyIncomplete`, `Run.budgetFromMs`, `RunPatch`), `api/src/actions.ts` (status output), a new store migration adding nullable `runs.verify_incomplete` (limited to the two causes) and `runs.budget_from_ms`, `store/src/rows.ts` and `store/src/runs.ts`, `service/src/run/status.ts`, `cli/src/render.ts`.

Review (`core/OWNERS`): the `packages/api` change and the store migration (`packages/store/migrations/**`) are `full` review; the store code (`packages/store/src/**`) is `standard`.

## Decisions

- Park on both causes the same way (brief criterion 3). Cause names are fixed codes: `max-turns`, `time-limit`.
- A valid report always wins, so a real rejection behaves exactly as before (brief criterion 4).
- Parking applies wherever `startVerify` runs: CI has finished and is not red. A repo with no CI checks (verify after the no-checks grace) is parked too; its tier is `full-review` either way. Assumption: this is wanted, as the PR would otherwise be lost the same way.
- No time left before verify parks (cause `time-limit`) instead of failing `limit`: the build finished and CI passed, so the pull request is kept for the owner, whether the time ran out in the build, in an earlier verify, or before the verify of a moved head. This is the backstop that keeps every path through `startVerify` from failing `limit` after a park.
- An owner's request for changes on a parked run restarts the run's time budget (`budgetFromMs`): the owner asked for the work, and this is the same limit a fresh run would get, so nothing runs with a higher limit. A head moved by someone else does not restart it: its verify uses what is left, and parks again when nothing is. A conflict fix and the review agent do not restart it either (no owner asked).
- `budgetFromMs` is the one budget-start field: spec 3's retry sets it too. It is cleared when a verify produces a report, and when the head moves on a run in its review wait, so the restart covers only the verify (and fix) it was given for; a push by someone else while the granted verify waits on CI does not take the grant away.
- A cap stop parks as `time-limit`, not as a cause of its own: the simpler way, and to the owner both mean the step ran out of what the run may spend. The caps are per run and a retry from verify (spec 3) reuses the run, so a retry of a cap-stopped verify stops at the cap again; until the Policy's cap is raised, the owner reviews by hand.
- `factory/verify` is set to `failure`, the same state a failing verdict sets today. The service's own merge does not read it (`tryMerge` and auto-merge use `ciChecks`, which drops every `factory/*` context, `review/rules.ts:28`); whether a person can merge the pull request before acting depends on the repo's branch rules (a rule that requires `factory/verify` to pass blocks it), exactly as for a failing verdict today. Tier `full-review` means the service merges only after the owner approves the head.
- The cause is stored on the run (a column) rather than read back from the log, so status, the tracker comment and the retry in spec 3 read one field.
- No auto-merge report is written for a park; `tierReportPending` skips parked runs instead, so the tracker comment is not delayed and no report-only row has to be invented.
- A new tier reason `verify-incomplete` is added before `program` and `onboarding` in `TIER_REASONS` (an existing test pins those two as the last).
- Session pull request reviews (`runId` null) are unchanged.

## Out of scope

- The verify turn budget (spec 2) and retrying from verify (spec 3).
- Build steps and the onboarding path; fix steps beyond the fresh budget in Change item 7.
- Tracker status comments beyond what the status action already feeds and the `tierReportPending` skip.

## Acceptance criteria

- When verify ends with errorCode max-turns and no report, after a successful build and green CI, the run is not marked failed. The item is parked in review with tier full-review.
- In that case the PR and the item status both carry a note saying verify was incomplete and why (max-turns, or the time limit).
- Verify hitting its time limit without a report is handled the same way as hitting its turn limit.
- A verify step that returns a report with a failing verdict still produces the same outcome as before.
- With no time left before verify, the run is parked as time-limit with no step run (not failed limit), after re-reading that it is still waiting. A verify step ended by the run's call or dollar cap also parks as time-limit.
- budgetLeftMs counts wall time from the run's budgetFromMs (null: from the start of the run). budgetFromMs is cleared by a verify report, and by a head move only on a run in its review wait; a run waiting on CI keeps it.
- An owner's request for changes on a run with verifyIncomplete set starts the fix with a fresh time budget: fix.started stores budgetFromMs as the run's wallMs and clears verifyIncomplete. A fix the review agent asks for gets no fresh budget.
- tierReportPending returns false for a run with verifyIncomplete set, so the tracker's needs-you comment for a parked run is not held for TIER_REPORT_GRACE_MS.
- Tests for this behaviour are in the service package's review poller tests, and only the touched test files are run.

## Tests

In `core/packages/service/src/review/poller.test.ts` (run alone):
- verify step result `{ ok: false, errorCode: 'max-turns' }` after green CI: run `waiting`/`review`, not failed; item `in_review`; tier `full-review` with reasons `['verify-incomplete']`; `factory/verify` is `failure`; one stamped `verify-incomplete` comment naming max-turns; `verifyIncomplete` is `max-turns`.
- the existing `timedOut` case ("a verify timeout fails it (limit)") is rewritten to expect the same parking with cause `time-limit`.
- the existing "no wall-clock budget left fails the run with limit and starts nothing" is rewritten: no step starts, and the run is parked with cause `time-limit` (status, comment, tier, moves as above).
- a parsed review brief with a failing verdict: same status, tier, comment and moves as before; `verifyIncomplete` and `budgetFromMs` null.
- no report without `max-turns` or `timedOut`: still fails `harness`/`no-report`; invalid report still `report-parse`.
- head moved after a time-limit park (`wallMs` at the timeout, the run in its review wait): `verifyIncomplete` and `budgetFromMs` are null after the move; once CI on the new head is green, no step starts and the run parks again with cause `time-limit`, with a second `verify-incomplete` comment stamped with the new head; the run is never `failed`.
- owner requests changes on a time-limit park (`wallMs` at the timeout): the fix step starts (not failed `limit`); the `fix.started` transaction set `budgetFromMs` to the old `wallMs` and `verifyIncomplete` to null; after the fix's push and green CI, verify of the new head runs a step; with a report, `budgetFromMs` is null again.
- the review agent asks for changes on a max-turns park with budget left: the fix starts; `verifyIncomplete` is null after `fix.started`, and `budgetFromMs` stays null.
- the review agent asks for changes on a time-limit park (no time left): no fix starts, the run stays `waiting`/`review` with `verifyIncomplete` set, not failed.
- after an owner-requested fix on a time-limit park pushed, a push by someone else while the run waits on CI keeps `budgetFromMs`, and verify of the new head runs a step.
- verify ended by the run's call cap (`timedOut` from the cap) with no report parks with cause `time-limit`.
- a run killed or expired while the no-budget park is about to happen (not `waiting` on re-read): no `factory/verify` status and no comment.
- a conflicting pull request on a time-limit park (conflict fixes on): `conflict.needs_you` with why `budget`, the run stays `waiting`/`review` with `verifyIncomplete` set, not failed.
- a replayed park (the stamp already on the pull request) posts no second comment.
- status: the item's status output carries `verifyIncomplete` (in the same test file, through the status action, or in `run/status` tests if they exist for the row).

In `core/packages/service/src/review/rules.test.ts`: `budgetLeftMs` with `budgetFromMs` null is unchanged; with `budgetFromMs` set it counts only the wall time since it.

In `core/packages/service/src/items/updates-review.test.ts`: for the review wait's `run.transition` row, a run with `verifyIncomplete` set and a fresh `tier.chosen` with no `automerge.report` gets its "needs you" update at once (`person: 'not-lowest-tier'` with auto-merge on, `person: 'manual'` with it off), not null; the same run without `verifyIncomplete` is still held (the existing T-L2 tests stay as they are).

## Risks

- Store migration: two new nullable columns; check the memory and Postgres stores and the initial-migration test.
- `TIER_REASONS` and the `tier.chosen` event schema are wire contracts read by the API's door clients (for example the asf-gui console); the CLI does not render tier reasons (`cli/src/render.ts:258` shows the tier only), so no CLI text changes for the reason.
- `budgetLeftMs` is shared by verify, fix, conflict and the review agent; with `budgetFromMs` null every caller must behave exactly as today.
- After a parked run's verify reports, `budgetFromMs` is cleared, so a later fix on a run past its time limit fails `limit`, as any run past its time limit does today.
- A stamped comment repeated after a crash must not post twice (stamp covers it).
- Reviewer focus: the order of checks in `startVerify`, so a killed or ended run still gets no status or comment; and the fresh budget in `startFix` applies only to an owner's review on a run with `verifyIncomplete` set, and the "starts nothing" rule only to the review agent's request on such a run.
