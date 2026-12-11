# Retry a verify-incomplete item from verify on its existing pull request

## Goal

When the owner retries an item parked as verify-incomplete (spec 1), the factory runs verify again on the existing pull request head instead of starting a new run. No build step runs, and no new branch or pull request is made, so a retry costs one verify step instead of a full 20-minute rebuild.

Implement as specified in `specs/GH-104/3-retry-from-verify.md`. Build it after spec 1 (`1-verify-incomplete-parks.md`) has merged: it needs spec 1's run fields `verifyIncomplete` and `budgetFromMs`, its park, and its stamped `verify-incomplete` comment.

## Today

- `retry` in `core/packages/service/src/run/actions.ts` accepts only a `failed` or `cancelled` item with no active run, and creates a new run (`createRetryRun`) that builds from scratch on a new `factory/<key>-<run>` branch.
- Its output is `{ key, runId, state: 'queued' }` (`retry` in `core/packages/api/src/actions.ts`). The CLI test `core/packages/cli/src/commands.test.ts:257` stubs that output with `state: 'queued'`.
- After spec 1, a verify-incomplete item is `in_review`, its run `waiting`/`review` with `verifyIncomplete` set and its pull request open; `retry` refuses it (`not-failed`).
- `headMoved` in `core/packages/service/src/review/poller.ts` already moves a run from `waiting`/`review` back to `waiting`/`ci` (item `in_review` to `running`); the poller's `ciPhase` then runs `startVerify` on the head once CI is finished.
- After spec 1, `budgetLeftMs` measures the run's time budget from `budgetFromMs` (null: from the start of the run); `budgetFromMs` is cleared by a head move on a run in its review wait and by a verify report (a run waiting on CI keeps it); `startVerify` with no budget left parks the run as `time-limit` instead of running a step, which is the case after a time-limit stop.
- Spec 1's park comment is stamped `verify-incomplete` with the run and head (`postStampedComment`, `core/packages/service/src/publish/stamp.ts`), so a second park on the same head would find the first comment's stamp and post nothing.

## Change

- `retry` on an item that is `in_review` whose active run is `waiting`/`review` with `verifyIncomplete` set (and the same owner checks as today):
  - creates no run, branch or pull request and calls no build step;
  - in one guarded transaction: sets `verifyIncomplete` to null, sets the run's tier to null, sets `budgetFromMs` (spec 1's field) to the run's current `wallMs`, appends a `verify.retry` log row with `{ headSha }`, and moves the run `waiting`/`review` to `waiting`/`ci` (CI wait expiry as `headMoved`) and the item `in_review` to `running`;
  - returns `{ key, runId: <the same run>, state: 'waiting' }`.
- The poller then verifies the same head on its next tick, as for any run waiting on CI (CI is already finished, so verify runs at once), with the time budget measured from the retry. No change in `startVerify` is needed for this: `budgetLeftMs` already reads `budgetFromMs`.
- `budgetFromMs` lasts only for the retried verify: spec 1 clears it when that verify produces a report. If the head moves while the retried run waits on CI, the existing head-moved path applies; it keeps `budgetFromMs` on a run waiting on CI (spec 1), so the new head is verified under the retry's budget.
- A retried verify that is incomplete again parks again on the same head (spec 1) and posts a new comment: `CommentStamp` gains an optional `attempt` (an integer, at least 2), and `stampLine` appends ` attempt=<n>` only when it is given, so attempt 1 and every existing stamp are unchanged. The park's attempt is 1 plus the number of the run's `verify.incomplete` rows for that head written before it; the comment is posted before the park's transaction (spec 1), so a park redone after a crash computes the same attempt and still posts nothing twice.
- Any other `in_review` item is still refused as today (`not-failed`); `failed` and `cancelled` items retry as today.
- The `retry` output's `state` becomes `'queued' | 'waiting'`; the CLI's retry message names which happened ("verifying again" for `waiting`).

Likely files: `run/actions.ts`, `review/verify.ts` (the park's attempt), `publish/stamp.ts`, `api/src/actions.ts`, `api/src/events.ts` (`verify.retry` row), `store/src` (the retry transaction, if it needs a new store call), the CLI retry renderer. No migration: `budgetFromMs` and `verifyIncomplete` come from spec 1.

Review (`core/OWNERS`): the `packages/api` change is `full` review; a `packages/store/src/**` change is `standard`. This spec adds no migration.

## Decisions

- Retry reuses the parked run rather than creating a new one, so the pull request, branch, head and run history stay as they are and nothing else (lane slots, daily run cap) counts it as a new run.
- The verify retry gets the run's configured timeout again, measured from the retry (`budgetFromMs`). This is the same limit a fresh retry run would get, so nothing retries with higher limits; it is the same rule spec 1 applies to an owner's request for changes on a parked run. Without it, a time-limit stop could never be retried.
- Turns follow spec 2's rule on the same diff.
- If the retried verify is incomplete again, spec 1 parks it again with a new comment (attempt 2, 3, ...); the owner can retry again or review by hand.

## Out of scope

- Retrying from verify for runs that failed before spec 1 shipped.
- Retrying a run parked in review for any other reason.
- An automatic retry without the owner asking.

## Acceptance criteria

- Retrying an item parked as verify-incomplete starts at verify on the existing PR head commit. No build step runs and no new branch or PR is created.
- The retry sets the run's budgetFromMs to its wallMs, so the retried verify gets the run's configured timeout measured from the retry.
- A retried verify that is incomplete again on the same head posts a new verify-incomplete comment: its stamp carries attempt=<n> from 2 on. Stamps for attempt 1 are unchanged, and a replayed park posts nothing twice.
- Any other in_review item is still refused not-failed; failed and cancelled items retry as before. The retry output's state is queued or waiting.
- Tests for this behaviour are in the service package's run tests, and only the touched test files are run.

## Tests

In `core/packages/service/src/run/run.test.ts` (or `review/poller.test.ts` where the fake forge and poller are wired; run alone):
- park an item as verify-incomplete (spec 1), call `retry`: the output names the same run with state `waiting`; no run is created; no build step is requested from the fake harness; the forge shows no new branch or pull request; the run is `waiting`/`ci` and the item `running`; `verifyIncomplete` is null and `budgetFromMs` is the run's `wallMs`.
- the next poll runs one verify step on the same head commit; with a report it moves to review as usual and `budgetFromMs` is null.
- a time-limit park retried gets a positive verify budget (the step runs instead of parking again).
- a retried verify that is incomplete again on the same head parks again and posts a second `verify-incomplete` comment whose stamp carries `attempt=2`; a replay of that park posts nothing.
- retry, then a head move before the poll verifies: `budgetFromMs` is kept, and verify of the new head runs a step (not parked, not `failed`).
- `retry` on an `in_review` item without `verifyIncomplete` is still refused `not-failed`; a `failed` item still gets a new queued run.

In `core/packages/service/src/publish/scope.test.ts` (where the stamp tests are today): a stamp without `attempt` is byte-for-byte today's line; with `attempt: 2` it ends ` attempt=2` and does not match the attempt-1 stamp.

In `core/packages/cli/src/commands.test.ts`: the retry case at line 257 keeps `state: 'queued'`, and a new case stubs `state: 'waiting'` and checks the "verifying again" message.

## Risks

- The `retry` output schema widens: the CLI (`cli/src/commands.test.ts:257` and the retry renderer) and every door client that reads `state`, such as the asf-gui console, must accept `'waiting'`.
- A concurrent kill or merge between the retry and the poll: the move must be a guarded transaction (`StoreConflictError` gives the existing `conflict` error).
- A verify stopped by the run's call or dollar cap parks as `time-limit` (spec 1); the caps are per run and the retry reuses the run, so the retried verify stops at the cap again until the Policy's cap is raised.
- The stamp line is matched exactly (`hasStamp`); an attempt suffix on attempt 1 would make a replayed first park post twice.
- Reviewer focus: `budgetFromMs` is set only by the retry and spec 1's owner-requested fix, and cleared by a head move on a run in its review wait and by a verify report.
