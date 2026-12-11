# Give verify more turns on large diffs, up to a fixed limit

## Goal

Large pull requests must be verifiable. Verify gets a turn budget that grows with the size of the diff it reviews, from today's 30 turns up to a fixed upper limit, so a big change is less likely to stop at the turn limit without a report (the GH-92 case stopped after 31 turns).

Implement as specified in `specs/GH-104/2-verify-turns-scale.md`.

## Today

- `STEP_LIMITS.verifyTurns` is 30 (`core/packages/api/src/steps.ts`); `STEP_LIMITS.diffBytes` (200 KiB) caps the diff verify reads and sets `diffTruncated` beyond it.
- The step table gives verify fixed turns: `STEP_TOOLS.verify.maxTurns = STEP_LIMITS.verifyTurns` (`core/packages/api/src/harness.ts`; the field's type is `number | 'limits'`, and the seat-box table is built from it).
- `LaunchInput.maxTurns` is a required number (`core/packages/seams/src/types.ts:288`, documented as used for build and fix only).
- The Claude harness ignores the launch's `maxTurns` for kinds with fixed turns (`turnsFor` in `core/packages/harness-claude/src/launch.ts`); the fake harness does the same (`core/packages/seams/src/fakes/harness.ts:148`).
- The executor passes `stepMaxTurns(config)` as `maxTurns` for every kind except scan and ask (`core/packages/service/src/run/executor.ts`, the `ctx.harness.launch` call), which verify then ignores.
- A launch that throws (a `HarnessLaunchError`) is rethrown by the executor's `runStep`; `runStep` in `review/steps.ts` turns any such error into outcome `refused` with reason `sandbox` (logged `review.step_error`), and `startVerify` fails the run with that reason.
- `runVerifyStep` in `core/packages/service/src/review/verify.ts` reads the diff (`readDiff`) and calls `runStep` with the verify input; it has the diff size in hand. Run verify (`startVerify`), session verify (`review/reviewer.ts`) and the review agent (`review/agent.ts`) all go through it.
- Tests pin verify's fixed 30 turns: `core/packages/harness-claude/src/launch.test.ts:316` (every kind launched with `maxTurns` 7; verify expects `30`) and `core/packages/seams/src/contract/harness.ts:169` (expects the table's number for any kind not `'limits'`).
- The `verify.done` row schema (`core/packages/api/src/events.ts:544`) is `.strict()`.

## Change

- A pure function `verifyTurnsFor(diffBytes, config)` in `core/packages/service/src/run/limits.ts`:
  - 30 turns (`STEP_LIMITS.verifyTurns`) for a diff of at most 32 KiB;
  - plus 5 turns for each started 16 KiB above 32 KiB;
  - never more than `STEP_LIMITS.verifyTurnsMax` (new, 60), and never more than the Policy ceiling `policy.ceilings.maxTurns`, but never fewer than 30.
  - `diffBytes` is the UTF-8 byte length of the diff given to verify (after the 200 KiB cut).
  - Its result is always an integer from `verifyTurns` to `verifyTurnsMax`.
- `runVerifyStep` always computes the turns and sets them on the step request: a new optional `maxTurns` on `RunStepRequest` in `core/packages/service/src/context.ts`, which every verify-kind request from `runVerifyStep` carries (run verify, session verify, the review agent).
- The executor's launch `maxTurns` for a verify step is `req.maxTurns ?? STEP_LIMITS.verifyTurns`, so a verify request without it (none is expected) launches with today's 30. Other kinds keep today's value; their requests' `maxTurns` is ignored.
- The step table's verify row becomes a bounded kind: `STEP_TOOLS` `maxTurns` gains a third form `{ min: number; max: number }`, and verify is `{ min: STEP_LIMITS.verifyTurns, max: STEP_LIMITS.verifyTurnsMax }`. The seat-box table built from it follows.
- The harness range check: `turnsFor` returns the launch's `maxTurns` for a bounded kind when it is an integer from `min` to `max`, and throws `HarnessLaunchError('bad-turns')` for anything else (no clamping). The fake harness applies the same rule and throws on an out-of-range verify launch.
- A verify launch outside that range: the launch throws, no step runs, and as for any launch error today the step ends `refused` with reason `sandbox`; `startVerify` fails the run `sandbox` (it is not an incomplete verify, so spec 1 does not park it), session verify reports no review, and the review agent logs no verdict. Only a bug can reach this, since `verifyTurnsFor` and the fallback both stay in range.
- `LaunchInput.maxTurns`'s doc comment says verify uses it within its bounded range.
- `verify.done` gains the turn budget used as an optional field: `turns: z.number().int().positive().optional()`. New rows always carry it; rows written before this change, without it, still parse.

Likely files: `run/limits.ts`, `review/verify.ts`, `service/src/context.ts`, `run/executor.ts`, `api/src/steps.ts`, `api/src/harness.ts`, `api/src/events.ts`, `seams/src/types.ts` (doc comment), `seams/src/fakes/harness.ts`, `seams/src/contract/harness.ts`, `harness-claude/src/launch.ts`, and the seat-box table.

Review (`core/OWNERS`): the `packages/api` change, the `packages/seams` change, `packages/service/src/context.ts` and `packages/harness-claude` are `full` review. This spec adds no migration and no store change.

## Decisions

- Grow the budget with diff size rather than read the diff in chunks: one step, one report, no merge of partial reports. The brief allows either.
- Floor 30 keeps small diffs exactly as today; ceiling 60 bounds cost; at 5 turns per 16 KiB the ceiling is reached at about 128 KiB.
- The Policy ceiling still bounds verify, but cannot push it below today's 30 (verify ignored the ceiling until now; lowering it would be a new restriction).
- The harness refuses an out-of-range verify rather than clamping it: the range is a contract between the service and the harness, and a value outside it is a bug to surface, not to hide.
- `turns` on `verify.done` is optional because the event schema is strict and old rows lack it.

## Out of scope

- Parking on an incomplete verify (spec 1) and retrying from verify (spec 3).
- Chunked diff reading; changing `diffBytes`.
- Build, fix, spec, scan and ask turns.

## Acceptance criteria

- Verify on a large diff gets more turns than on a small diff, or reads the diff in chunks, up to a fixed upper limit. A test shows the budget for small and large diffs.
- runVerifyStep always sets maxTurns on the verify request (verifyTurnsFor: 30 to 60). The executor launches verify with req.maxTurns ?? STEP_LIMITS.verifyTurns.
- The Claude harness and the fake harness take a verify launch's maxTurns only as an integer from 30 to 60 and refuse anything else with bad-turns; such a launch ends refused, and the run fails sandbox (it is not parked).
- verify.done carries the turn budget used as an optional turns field; rows written without it still parse.
- Tests for this behaviour are in the service package's tests next to the turn-limit code, and only the touched test files are run.

## Tests

- A unit test of `verifyTurnsFor` (in a service test file beside `run/limits.ts`, for example a new `run/limits.test.ts`): 1 KiB gives 30; 32 KiB gives 30; 64 KiB gives 40; 200 KiB gives 60; a Policy ceiling of 40 caps a 200 KiB diff at 40; a ceiling of 10 still gives 30.
- In `core/packages/service/src/review/poller.test.ts`: a verify of a large diff launches with more turns than a small one (read from the fake harness's launch input or the `verify.done` row, whose `turns` is set).
- In the executor's tests: a verify request without `maxTurns` launches with 30.
- `core/packages/api` events tests: a `verify.done` row without `turns` still parses; one with `turns` parses.
- Tests that pin fixed verify turns change:
  - `core/packages/harness-claude/src/launch.test.ts:316` ("triage, verify and spec are fixed"): verify is no longer fixed; launched with an in-range `maxTurns` it gets that value. New cases there: verify honours an in-range `maxTurns` (30, 45, 60) and refuses an out-of-range one (29, 61, 2.5, 7) with `bad-turns`.
  - `core/packages/seams/src/contract/harness.ts:169`: the expected turns for a bounded kind are the launch's `maxTurns` (the contract input's 60 is in range), and the contract checks that an out-of-range verify launch throws.
  - `core/packages/harness-claude/src/constants.test.ts:40` (`CLAUDE_STEP_TOOLS.verify.maxTurns` is 30): expects the range `{ min: 30, max: 60 }`.
  - `core/packages/harness-claude/src/seat.test.ts:124` compares the seat table's `maxTurns` with `toBe`; with the range form it must compare with `toEqual` (or the seat table must share the same object).
  - `core/packages/seams/src/fakes/harness.test.ts:45` (`runStep` launches every kind with `maxTurns: 5`, and line 197 runs verify): verify now needs an in-range value, for example 30.
  - Any other test that launches verify directly on a harness with a `maxTurns` outside 30..60 (the service's tests go through the executor and `runVerifyStep`, so they get an in-range value).

## Risks

- In count mode a run's call cap is `2 x maxTurns` of the runner; a longer verify uses more of it. Check that a 60-turn verify fits under the default cap. Hitting the cap ends the step as `timedOut` (`run/executor.ts:1021-1025`): before spec 1 that fails the run `limit`; with spec 1 it parks the run as `time-limit`.
- The step table is shared by the sandbox and seat-box hosts; both must accept the bounded verify turns.
- Every reader of `STEP_TOOLS[kind].maxTurns` (`turnsFor`, the fake harness, the contract, the seat-box table) must handle the new range form; a reader that treats any non-`'limits'` value as a number breaks.
- Reviewer focus: the harness check that the launch's turns stay in range.
