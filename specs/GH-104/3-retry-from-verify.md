# Retry a verify-incomplete item from verify on its existing pull request

## Goal

When the owner retries an item parked as verify-incomplete (spec 1), the factory runs verify again on the existing pull request head instead of starting a new run. No build step runs, and no new branch or pull request is made, so a retry costs one verify step instead of a full 20-minute rebuild.

## Today

- `retry` in `core/packages/service/src/run/actions.ts` accepts only a `failed` or `cancelled` item with no active run, and creates a new run (`createRetryRun`) that builds from scratch on a new `factory/<key>-<run>` branch.
- Its output is `{ key, runId, state: 'queued' }` (`retry` in `core/packages/api/src/actions.ts`).
- After spec 1, a verify-incomplete item is `in_review`, its run `waiting`/`review` with `verifyIncomplete` set and its pull request open; `retry` refuses it (`not-failed`).
- `headMoved` in `core/packages/service/src/review/poller.ts` already moves a run from `waiting`/`review` back to `waiting`/`ci` (item `in_review` to `running`); the poller's `ciPhase` then runs `startVerify` on the head once CI is finished.
- `startVerify` gives verify what is left of the run's wall clock (`budgetLeftMs(run, timeoutMinutes)`) and fails the run `limit` when nothing is left, which is the case after a time-limit stop.

## Change

- `retry` on an item that is `in_review` whose active run is `waiting`/`review` with `verifyIncomplete` set (and the same owner checks as today):
  - creates no run, branch or pull request and calls no build step;
  - in one transaction: clears `verifyIncomplete`, sets the run's tier to null, records the run's current `wallMs` as the start of the verify retry (new run field `verifyRetryFromMs`), appends a `verify.retry` log row with the head, and moves the run `waiting`/`review` to `waiting`/`ci` (CI wait expiry as `headMoved`) and the item `in_review` to `running`;
  - returns `{ key, runId: <the same run>, state: 'waiting' }`.
- The poller then verifies the same head on its next tick, as for any run waiting on CI (CI is already finished, so verify runs at once). If the head moved meanwhile, the existing head-moved path applies.
- `startVerify` measures the time budget of a retried verify from `verifyRetryFromMs`: the run's configured timeout minus the wall time used since the retry, so a time-limit stop can be retried under the same limit.
- Any other `in_review` item is still refused as today (`not-failed`); `failed` and `cancelled` items retry as today.
- The `retry` output's `state` becomes `'queued' | 'waiting'`; the CLI's retry message names which happened ("verifying again" for `waiting`).

Likely files: `run/actions.ts`, `review/verify.ts`, `api/src/actions.ts`, `api/src/events.ts` (`verify.retry` row), `api/src/store.ts` and the store package (nullable `runs.verify_retry_from_ms`, in a new migration), the CLI retry renderer.

## Decisions

- Retry reuses the parked run rather than creating a new one, so the pull request, branch, head and run history stay as they are and nothing else (lane slots, daily run cap) counts it as a new run.
- The verify retry gets the run's configured timeout again, measured from the retry. This is the same limit a fresh retry run would get, so nothing retries with higher limits. Assumption for the reviewer to check: without it, a time-limit stop could never be retried.
- Turns follow spec 2's rule on the same diff.
- If the retried verify is incomplete again, spec 1 parks it again; the owner can retry again or review by hand.

## Out of scope

- Retrying from verify for runs that failed before spec 1 shipped.
- Retrying a run parked in review for any other reason.
- An automatic retry without the owner asking.

## Acceptance criteria

- Retrying an item parked as verify-incomplete starts at verify on the existing PR head commit. No build step runs and no new branch or PR is created.
- Tests for this behaviour are in the service package's run tests, and only the touched test files are run.

## Tests

In `core/packages/service/src/run/run.test.ts` (or `review/poller.test.ts` where the fake forge and poller are wired; run alone):
- park an item as verify-incomplete (spec 1), call `retry`: the output names the same run with state `waiting`; no run is created; no build step is requested from the fake harness; the forge shows no new branch or pull request; the run is `waiting`/`ci` and the item `running`.
- the next poll runs one verify step on the same head commit; with a report it moves to review as usual.
- a time-limit park retried gets a positive verify budget (the step runs instead of failing `limit`).
- `retry` on an `in_review` item without `verifyIncomplete` is still refused `not-failed`; a `failed` item still gets a new queued run.

## Risks

- The `retry` output schema widens; check every door and the CLI that read `state`.
- A concurrent kill or merge between the retry and the poll: the move must be a guarded transaction (`StoreConflictError` gives the existing `conflict` error).
- Reviewer focus: the budget change in `startVerify` must only apply after a verify retry.
