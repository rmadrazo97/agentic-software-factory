# Review B — thinness · operator-model v0

Verdict: right shape, about a third too long. One blocker (uncounted surface), then cuts. Spec delta stays **none** if issue 1 is fixed as proposed.

## Issues

1. **Blocker — "no event, no door action" does not hold as written (value 1).** A 60-minute grant "writes `operator.access`", but the grant is a cloud role (spike 2) the service cannot see. S-457's own lightest adoption calls it "a `factory` action": a door action. Likewise the emergency key signs in to the host and the GitHub App, outside the service, yet a digest line reports "days since the last drill"; `kill_switch` (scope, actor) cannot tell a drill from a real pull. **Fix:** state who emits `operator.access` using only what exists (the Langfuse invite per telemetry; for host access, the client's cloud audit log is the record and the digest does not list it), and keep "last drill" in the fleet list and the weekly meeting only. Then the two digest lines drop to zero or one, and "no new surface" is true.

2. **Major — ring 1 is built for clients we have not met (value 1).** Ring 0 already exists (agents: "we try each upgrade on our own factory first") and the 7 days exist (security). The only new part is ring 1 with a fixed 3-working-day bake, which pushes ring 2 to about day 12 of a 14-day `patch.stale` (the draft's own spike 1). S-459 says "two channels only"; the Solo default is already "0 and 2". **Fix:** default two rings; ring 1 is one value in the fleet list, added at three clients. Spike 1 disappears.

3. **Major — restated closed rules should be pointers.** No standing access, time-limited and logged (security threat table; telemetry "Our access"); client merges pinned pull requests (security); named Viewers (telemetry); queues and fails closed, three pages (runtime, telemetry); no production credentials (decision 7); no fork (decision 14); 20-client ceiling (decision 16); client keeps daily review (F-003); rings never decide `replay` (agents). **Fix:** one "Already decided" list of links. "Service vs people" and Q16 rows 1–3 shrink to two lines.

4. **Major — "First hires" decides what owner question 5 says is not decided.** Decision log: team stays with the owner. **Fix:** cut the section; keep one sentence (skilled review is the scarce input [S-455, S-456]) under Capacity.

5. **Major — the 5+ column.** A firm we are not. **Fix:** drop the column; keep the single line "24/7 needs about eight on rotation [S-462]".

6. **Minor — fleet list has unused fields.** `maintenance window` is used nowhere in the draft; `last drill` duplicates the digest line. **Fix:** client, line, ring, pause, last drill, plus one change-lock range.

7. **Minor — emergency key is only new on Line A.** At Solo and Line B the client already owns the host and the GitHub organisation. **Fix:** scope key and drill to Line A; elsewhere one sentence. Drill cadence becomes a default the contract may change.

8. **Minor — the second-person rule appears four times** (roles table; rows "Second person", "Write access", "Pack change review"). **Fix:** one row.

9. **Minor — cut:** "track pack items reused per client" (a metric with no reader); "one runbook per page" (three documents for three pages the service already explains; write one page); the 70% figure (a spike number: say "has room, by the operator's own four-week numbers").

10. **Minor — the 60 minutes.** S-457 measures 30; "30–60" is our adoption. Keep one number, mark it a default.

## New vs restated invariants

| New here (keep) | Restated (pointer) |
|---|---|
| No fleet-wide command channel, no shared key [S-460] | No standing access; logged sessions |
| Client-held emergency key, drilled (Line A) [S-463] | Client merges pinned update pull requests |
| Change lock [S-457] | 7-day age; own factory first |
| Business-hours response; no 24/7 below about eight [S-462] | Fail closed, queue, kill switch, three pages |
| Second person signs write access | No fork; one VM per client; no production credentials |
| Field work lands in the client repo first, then sanitized pack | Named Viewers; client owns Langfuse |

## Smallest design that closes the item

Two roles; capacity in reviewed changes; six rules (left column above); two rings; one fleet list; one Q16 table of three rows; one size table with two columns; owner questions. About half the current length.

## Spec delta

None, given fix 1. If the owner wants operator sessions in the digest, that is a door action or an adapter read and must be counted in telemetry, not here.

## Values (thinness lens only)

| # | Result |
|---|---|
| 1 | **Fail** until issues 1 and 2 are fixed |
| 4 | Pass |
| 9 | Pass; stronger once the key is scoped to Line A |

Note: `docs/operator-model/README.md` already holds this text; it should follow the review, not precede it.
