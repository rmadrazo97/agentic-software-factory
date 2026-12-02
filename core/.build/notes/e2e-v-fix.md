# Scenario (v): `dailyRuns.used` 0, expected 5

## Cause: time of day, not a regression

Nothing between b8a5e85 and HEAD changes how session verify steps are written or counted.
The failure depends on when the test runs. It fails whenever the scenario starts within about 12
minutes of 00:00 UTC. The failing run here was at about 23:5x UTC, and the shell read 23:59:55
UTC right after it.

- `dailyRunsUsed` (service/src/run/checks.ts) takes "today" from the service clock:
  `utcDayStart(ctx.clock.now())`.
- `countSessionVerifyStepsSince` compares that boundary with `run_steps.started_at`. Postgres
  stamps that column with real time (`now()`).
- The e2e World's `OffsetClock` is real time plus an offset that the scenario moves forward.
  Scenario (v) settles six heads at `HEAD_SETTLE_MS + 1 s` each, which adds about 12.1 minutes.
- If those 12 minutes carry the world clock past a UTC midnight that the database has not reached,
  the boundary is tomorrow's 00:00. Every step was stamped "yesterday", so the count is 0.

In production the service and the database read the same wall clock, so they never disagree about
the day. The product rule is correct. The bug is a harness artifact, and b8a5e85 has it too:
`OffsetClock`, `settleAndTick` and the count are unchanged since then.

### Evidence

| Run | Result |
|---|---|
| HEAD at 00:00:14 UTC | Passes on the default route |
| Same scenario, world clock pushed to 60 s before the next UTC midnight | Fails with the exact symptom: `expected +0 to be 5` |
| Same scenario, world clock 30 min behind real time | Passes |

## Fix (e2e harness only; product code and the expectation are unchanged)

- `e2e/src/support/world.ts`: adds the `WorldOptions.sameUtcDayMs` option. It is the furthest the
  scenario moves the clock forward while it still reads a count of "today (UTC)".
  - If that span plus a 5-minute margin could cross the next UTC midnight, the world clock starts
    that far behind real time. The service's day then never runs ahead of the database's.
  - In that case `lastSweep` is re-based on the shifted clock.
  - In every other case the world behaves exactly as before.
- `e2e/src/v-x-session-review.test.ts`: scenario (v) passes `sameUtcDayMs: 15 min`.

No plan rule changed. The assertion `dailyRuns.used === verify steps` is untouched.

## Checks

| Check | Result |
|---|---|
| Scenario file, default route | Passes (2/2) |
| Scenario file, `ASF_E2E_ROUTE=seat` | Passes (2/2) |
| `tsc -b` | Clean |
| `pnpm run lint` (Biome and shell lint) | Clean |
| `depcruise` | Clean |
| Service and store suites | 2777 pass, 1 fails (below) |

The failing test is `store/src/triggers.test.ts`, "the day cap counts the UTC day; the hour caps
a sliding hour". The test is new since b8a5e85 and has its own time-of-day bug:

- It moves rows to `GREATEST(UTC day start, now() - 61 min)`.
- In the first 61 minutes of a UTC day, that value is inside the last hour, so the hourly cap
  answers `capped`. The run here was at 00:06 UTC.
- It cannot pass in that window. I left it unchanged because it is outside this fix.

Not verified: an end-to-end run at real 23:50 UTC. faketime was not available here. The new start
offset puts the clock 20 minutes behind real time, and the run above with the clock 30 minutes
behind passed, which covers that case.
