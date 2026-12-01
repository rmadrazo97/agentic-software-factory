# ahead-v08-replay: `service/src/replay/**` (V8-10 Replay), built ahead

Sources: plan-v0.8 3.6 "Replay", §5 (`replay`, `RunStepRequest` replay form), §6 (replay tables), §7
inv-80, §8 V8-10, §9 (bx); agents README "Scoring: replay" and invariants 3, 4; cost (80% rule);
v0.7 `service/src/budget` (`mayStart`, `startClassOf`); `@asf/release` `replay.ts` (planning, scoring).

## What it is

| File | What |
|---|---|
| `replay.ts` | `createReplay(deps)`: the `replay` action (set) and the tick (runs); `replayDepsFromContext`; `replayWait` |
| `candidates.ts` | Merged rows → `ReplayCandidate`s; `isTestPath` (fixed rule); the brief re-read by hash |
| `grader.ts` | `ReplayGrader`: held-out tests in a fresh sandbox behind a closed proxy |
| `release-replay.ts` | Vendored `packages/release/src/replay.ts` (b33e1d1): `planReplay`, `checkReplayRun`, `scoreReplay` |
| `proposed-contract.ts`, `proposed-ids.ts` | Contract additions (request: `.build/requests/ahead-v08-replay.md`) |
| `testing/` | `MemoryReplayStore` (the proposed store semantics), the fixture world |

## Choices (ours)

- Base: fast-forwarded to `0332e34` (v0.7) so the real v0.7 budget runs in the tests; one commit on top,
  only in `replay/**` and `.build/`.
- `@asf/release` is not a service dependency in any tree yet, so its replay module is vendored
  byte-for-byte except one import; V8-0 swaps it for the package (request §0).
- One open set at a time across runners; one replay run per tick; the next run starts only when the
  factory is not paused, no non-replay run is `queued` or `running` (`waiting` runs are not live
  work), the runner is still registered, and `Budget.mayStart({kind:'run', startClass:'background'})`
  is ok. `month-unknown`, a throwing budget and `unpriced` all wait.
- Start class: always `startClassOf({trigger:'replay', acceptedByLevelHolder:false})` = `background`,
  whatever the caller's level, so 80% queues it (tested on the real `LedgerBudget` at 79/80/99/100%).
- Each run: `checkReplayRun` (literals, unedited set, inputs not expired), then the brief read again
  (not redacted, stored and recomputed hash = the set's). Failure ends the set (`set-changed` /
  `inputs-expired`), never re-plans or widens it.
- Outcomes: executor throws → `infra`; killed → `infra` and the set ends `killed`; timed out, no
  valid `StepReport`, or `ok: false` → `failed` (as live work fails `limit`/`harness`); no worktree →
  `infra`; else the grader. The agent's report can fail a run, never pass one.
- Grader: held-out files read from the merge commit via `Publisher.checkout` (mirror read, deny
  applied); the candidate tar is put whole into the sandbox (the service never parses it), deleted test
  files are removed with a fixed `rm`, the held-out files are put second (they win), then
  `sh -c <test command>` with `PATH`, `HOME`, `CI` only. Proxy: the evidence check's closed plan.
  Exit 0 → passed; non-zero or timeout → failed; a `bad-tar` refusal (e.g. a symlink planted at
  `test/`) → failed; other sandbox/proxy errors or a signal → infra. Output is never read.
- A run row with no result (restart) is recorded `infra` and never re-run (unique per plan run).
- Spend per run: `store.spendOf({runId})` (the counted ledger; count mode's reported dollars are not
  in it: say so in the table's door text, or add `reportedMicros` there).
- Test files (fixed rule): any folder `test`, `tests`, `__tests__`, `spec`, `specs`, `e2e`, or names
  `*.test.*`, `*.spec.*`, `*_test.{go,py,rb,…}`, `test_*.py`, `*_spec.rb`, `*{Test,Tests,IT}.{java,kt,…}`.

## Tests (47, `pnpm --filter @asf/service test -- src/replay`)

| Acceptance | Test |
|---|---|
| inv-80 set over 200 runs refused, not trimmed; 198 is the largest | `replay.test.ts :: the set > a set over 200 runs …` |
| inv-80 publishes nothing, no `raise`: replay form literals, no forge/tracker/publish/holdLive/raises touched | `the runs publish nothing and have no raise > *` |
| inv-80 graded only by the service with held-out tests: fix passes, nothing/cheat fail, report cannot pass, symlink plant fails, closed proxy, no secret, deny applied | `graded only by the service …`, `a planted symlink …` |
| inv-80 waits behind live work; a request mid-set stops the next run; pause | `replays wait behind live work > *` |
| 80% rule queues it (v0.7 budget), always `background` | `the 80% rule queues it > *` |
| Fixed set: edit → `set-changed`, brief change → `inputs-expired`, kill → `killed`, restart orphan → `infra` | `the set is fixed … > *` |
| Candidates, test-path rule, brief re-read | `candidates.test.ts` |

No Postgres needed: the store additions are proposed; `MemoryReplayStore` encodes their semantics
(V8-1 should run the same cases against Postgres).

## Known limits

- A candidate can edit the test runner's own config (e.g. a `package.json` script) so that the
  held-out files do not run; the grader overlays only the merged change's test files. Regressions
  are read by a person (agents), and V8-10 could later also restore the app's test config files.
- The baseline test command has no stored home yet (request §6, open).
- Replanning in the same millisecond with the same inputs yields the same set ID and returns that
  set's view (deterministic by design).
