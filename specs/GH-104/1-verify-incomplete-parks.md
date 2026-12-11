# Park a run in full review when verify ends without a report at its turn or time limit

## Goal

A verify step that runs out of turns or time without returning a review brief must no longer fail a run whose build finished and whose CI passed. The run keeps its pull request, the item is parked in review with tier `full-review`, and both the pull request and the item status say verify was incomplete and why, so the owner can review by hand. Factory operators and pull request owners stop losing finished work (the GH-92 case: verify ended `max-turns` after 31 turns, the run failed `harness` with check `no-report`, and a 20-minute retry was needed).

## Today

- `core/packages/service/src/review/poller.ts` (`ciPhase`) calls `startVerify` once CI on the head has finished and is not red.
- `core/packages/service/src/review/verify.ts` (`startVerify`), after the step ran:
  - `result.timedOut` fails the run with reason `limit` and leaves `factory/verify` unset;
  - no review brief that parses fails the run `harness` with check `no-report` (no structured output) or `report-parse` (output that does not match `ReviewBriefSchema`);
  - a parsed review brief sets `factory/verify`, chooses the tier, posts the stamped review comment and moves the run to `waiting`/`review` and the item `running` to `in_review`.
- The harness reports a turn-limit stop as `result.result.errorCode === 'max-turns'` (`HarnessErrorCode` in `core/packages/seams/src/types.ts`).
- Tests: `core/packages/service/src/review/poller.test.ts` asserts today that a verify `timedOut` run fails `limit` with `factory/verify` unset.
- Status: `core/packages/service/src/run/status.ts` builds the item row and run view from the run (`tier`, `reason`, `waitKind`, ...); run fields come from `core/packages/api/src/store.ts` (`Run`, `RunPatch`) and the store package (`core/packages/store`).

## Change

In `startVerify`, after the existing `paused`, `deferred`, `refused`, `killed` and "run still waiting" checks:

1. Parse the report first. A valid review brief is handled exactly as today, whatever `timedOut` or `errorCode` say.
2. With no valid review brief:
   - `result.timedOut` is an incomplete verify with cause `time-limit`;
   - `result.result.errorCode === 'max-turns'` is an incomplete verify with cause `max-turns`;
   - anything else fails the run as today (`harness`, `no-report` or `report-parse`).
3. An incomplete verify parks the run instead of failing it:
   - sets `factory/verify` on the head to `failure` with the description `Verify incomplete (max-turns): review by hand` or `Verify incomplete (time limit): review by hand`;
   - posts one stamped pull request comment (`postStampedComment`, purpose `verify-incomplete`, the run and head) saying verify did not finish, the cause in plain words, that the change was built and CI passed, and that the owner should review it by hand. Fixed text only, nothing from the step's output;
   - in one store transaction: appends log row `verify.incomplete` with `{ cause: 'max-turns' | 'time-limit', headSha }`, appends `tier.chosen` with tier `full-review` and reason `verify-incomplete`, sets the run's tier to `full-review` and its new field `verifyIncomplete` to the cause, and moves the run `waiting` to `waiting` with `waitKind: 'review'` (same review expiry as today) and the item `running` to `in_review`;
   - stores no auto-merge report (the report is report-only, and tier `full-review` already means the head is never merged by the service);
   - returns `{ posted, statusSet, verdict: null }`.
4. `verifyIncomplete` is cleared (set to null) whenever a later verify of the run produces a report, and when the head moves (`headMoved` in `poller.ts`).
5. Item status: the status item row and run view (`run/status.ts`, the `status` action output in `core/packages/api/src/actions.ts`) carry `verifyIncomplete: 'max-turns' | 'time-limit' | null`; the CLI status line (`core/packages/cli/src/render.ts`) shows `verify incomplete (max-turns)` or `verify incomplete (time limit)` when set.

Likely files: `review/verify.ts`, `review/poller.ts`, `review/render.ts` (comment text), `api/src/states.ts` (`TIER_REASONS` gains `verify-incomplete`), `api/src/events.ts` (`verify.incomplete` row schema), `api/src/store.ts` (`Run.verifyIncomplete`, `RunPatch`), `api/src/actions.ts` (status output), a new store migration adding nullable `runs.verify_incomplete` limited to the two causes, `store/src/rows.ts` and `store/src/runs.ts`, `service/src/run/status.ts`, `cli/src/render.ts`.

## Decisions

- Park on both causes the same way (brief criterion 3). Cause names are fixed codes: `max-turns`, `time-limit`.
- A valid report always wins, so a real rejection behaves exactly as before (brief criterion 4).
- Parking applies wherever `startVerify` runs: CI has finished and is not red. A repo with no CI checks (verify after the no-checks grace) is parked too; its tier is `full-review` either way. Assumption: this is wanted, as the PR would otherwise be lost the same way.
- `factory/verify` is set to `failure`, the same state a failing verdict sets today, so branch rules that need a passing verify keep the PR unmergeable until a person acts.
- The cause is stored on the run (a column) rather than read back from the log, so status and the retry in spec 3 read one field.
- A new tier reason `verify-incomplete` is added before `program` and `onboarding` in `TIER_REASONS` (an existing test pins those two as the last).
- Session pull request reviews (`runId` null) and the review agent are unchanged.

## Out of scope

- The verify turn budget (spec 2) and retrying from verify (spec 3).
- Fix steps, build steps and the onboarding path.
- Tracker status comments beyond what the status action already feeds.

## Acceptance criteria

- When verify ends with errorCode max-turns and no report, after a successful build and green CI, the run is not marked failed. The item is parked in review with tier full-review.
- In that case the PR and the item status both carry a note saying verify was incomplete and why (max-turns, or the time limit).
- Verify hitting its time limit without a report is handled the same way as hitting its turn limit.
- A verify step that returns a report with a failing verdict still produces the same outcome as before.
- Tests for this behaviour are in the service package's review poller tests, and only the touched test files are run.

## Tests

In `core/packages/service/src/review/poller.test.ts` (run alone):
- verify step result `{ ok: false, errorCode: 'max-turns' }` after green CI: run `waiting`/`review`, not failed; item `in_review`; tier `full-review` with reason `verify-incomplete`; `factory/verify` is `failure`; one stamped `verify-incomplete` comment naming max-turns; `verifyIncomplete` is `max-turns`.
- the existing `timedOut` case is rewritten to expect the same parking with cause `time-limit`.
- a parsed review brief with a failing verdict: same status, tier, comment and moves as before; `verifyIncomplete` null.
- no report without `max-turns` or `timedOut`: still fails `harness`/`no-report`; invalid report still `report-parse`.
- status: the item's status output carries `verifyIncomplete` (in the same test file, through the status action, or in `run/status` tests if they exist for the row).

## Risks

- Store migration: a new nullable column; check the memory and Postgres stores and the initial-migration test.
- `TIER_REASONS` and the `tier.chosen` event schema are wire contracts; the CLI renders tier reasons.
- A stamped comment repeated after a crash must not post twice (stamp covers it).
- Reviewer focus: the order of checks in `startVerify`, so a killed or ended run still gets no status or comment.
