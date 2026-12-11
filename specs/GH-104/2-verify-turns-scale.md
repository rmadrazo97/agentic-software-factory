# Give verify more turns on large diffs, up to a fixed limit

## Goal

Large pull requests must be verifiable. Verify gets a turn budget that grows with the size of the diff it reviews, from today's 30 turns up to a fixed upper limit, so a big change is less likely to stop at the turn limit without a report (the GH-92 case stopped after 31 turns).

## Today

- `STEP_LIMITS.verifyTurns` is 30 (`core/packages/api/src/steps.ts`); `STEP_LIMITS.diffBytes` (200 KiB) caps the diff verify reads and sets `diffTruncated` beyond it.
- The step table gives verify fixed turns: `STEP_TOOLS.verify.maxTurns = STEP_LIMITS.verifyTurns` (`core/packages/api/src/harness.ts`, and the seat-box table built from it).
- The Claude harness ignores the launch's `maxTurns` for kinds with fixed turns (`turnsFor` in `core/packages/harness-claude/src/launch.ts`); the fake harness does the same (`core/packages/seams/src/fakes/harness.ts`).
- The executor passes `stepMaxTurns(config)` as `maxTurns` for every kind except scan and ask (`core/packages/service/src/run/executor.ts`), which verify then ignores.
- `runVerifyStep` in `core/packages/service/src/review/verify.ts` reads the diff (`readDiff`) and calls `runStep` with the verify input; it has the diff size in hand.

## Change

- A pure function `verifyTurnsFor(diffBytes, config)` in `core/packages/service/src/run/limits.ts`:
  - 30 turns (`STEP_LIMITS.verifyTurns`) for a diff of at most 32 KiB;
  - plus 5 turns for each started 16 KiB above 32 KiB;
  - never more than `STEP_LIMITS.verifyTurnsMax` (new, 60), and never more than the Policy ceiling `policy.ceilings.maxTurns`, but never fewer than 30.
  - `diffBytes` is the UTF-8 byte length of the diff given to verify (after the 200 KiB cut).
- `runVerifyStep` computes the turns and passes them on the step request (a new optional `maxTurns` on `RunStepRequest` in `core/packages/service/src/context.ts`). The executor uses it as the launch's `maxTurns` for a verify step.
- The verify row of the step tables becomes a bounded kind: the harness (`turnsFor`) uses the launch's `maxTurns` for verify when it is an integer from `verifyTurns` to `verifyTurnsMax`, refuses anything else with `bad-turns`, and stays fixed at 30 when none is given. The fake harness and the harness contract test follow the same rule.
- `verify.done` gains the turn budget used (`turns`), so the log shows it.
- Every verify-kind step goes through `runVerifyStep` (run verify, session verify, the review agent) and gets the same rule.

## Decisions

- Grow the budget with diff size rather than read the diff in chunks: one step, one report, no merge of partial reports. The brief allows either.
- Floor 30 keeps small diffs exactly as today; ceiling 60 bounds cost; at 5 turns per 16 KiB the ceiling is reached at about 128 KiB.
- The Policy ceiling still bounds verify, but cannot push it below today's 30 (verify ignored the ceiling until now; lowering it would be a new restriction).

## Out of scope

- Parking on an incomplete verify (spec 1) and retrying from verify (spec 3).
- Chunked diff reading; changing `diffBytes`.
- Build, fix, spec, scan and ask turns.

## Acceptance criteria

- Verify on a large diff gets more turns than on a small diff, or reads the diff in chunks, up to a fixed upper limit. A test shows the budget for small and large diffs.
- Tests for this behaviour are in the service package's tests next to the turn-limit code, and only the touched test files are run.

## Tests

- A unit test of `verifyTurnsFor` (in a service test file beside `run/limits.ts`, for example a new `run/limits.test.ts`): 1 KiB gives 30; 32 KiB gives 30; 64 KiB gives 40; 200 KiB gives 60; a Policy ceiling of 40 caps a 200 KiB diff at 40; a ceiling of 10 still gives 30.
- In `core/packages/service/src/review/poller.test.ts`: a verify of a large diff launches with more turns than a small one (read from the fake harness's launch input or the `verify.done` row).
- `core/packages/harness-claude/src/launch.test.ts`: verify honours an in-range `maxTurns` and refuses an out-of-range one.

## Risks

- In count mode a run's call cap is `2 x maxTurns` of the runner; a longer verify uses more of it. Check that a 60-turn verify fits under the default cap, and that hitting the cap defers rather than fails.
- The step table is shared by the sandbox and seat-box hosts; both must accept the bounded verify turns.
- Reviewer focus: the harness check that the launch's turns stay in range.
