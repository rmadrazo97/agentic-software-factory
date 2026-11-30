# Cost and Routing v0 — Review C (real world and safety)

> 2026-11-30 · Lens: operator, client, red team. Blockers first.

## Blockers

**1. The hard stop is weaker than stated (value 5).**
- *Scenario:* a fooled agent starts eight subagents, each asking for a maximum-length response. Usage is known only when a stream ends (telemetry spike 1), so all eight pass the check. S-408 says overshoot is one response "plus anything still-running subagents spend"; the draft keeps only the first half.
- *Scenario:* spike 1 fails. The fallback is "stop the step by the timeout path": invariant 1 is then false and the values row 5 fails, but the draft still says pass.
- *Fix:* check the sum when a request **starts**; cap concurrent model calls per proxy (ours: 4); state overshoot as concurrent calls × the largest response price. If spike 1 fails, record a values exception and halve the default `timeoutMinutes`. No new field.

**2. One monthly cap, hit on day 3, blocks the urgent fix.**
- *Scenario:* a scheduled maintenance lane loops across many items, each run inside its own cap. "No per-minute alarm" is true per run, false per factory. By day 3 the month is spent; the founder's production fix waits `queued`, behind 40 maintenance runs because "queue order is kept".
- *Fix:* at 80%, stop **every run no person asked for** (schedule, agent-raised, replay), not only replays: the last 20% is for human-accepted items. On resume, human-accepted items go first. Add one notice when a day spends over 10% of the month. Say how a raise takes effect (no restart) and that the notice names the provider cap, so nobody raises past it.
- Rows `queued` for a month outlive their brief text (30 days, decision 27). Cancel budget-queued runs after 14 days, into the digest.

## Major

**3. Prices changing mid-month.** `prices` is "dated", but nothing says when a call is priced. Recomputing moves the month total and can trip or lift the cap. A model ID with no price row costs $0, so no cap ever fires. *Fix:* price each call once, when logged, and store dollars with the price date; a run whose model ID has no price does not start; the digest shows one line "counted vs provider invoice" (S-408: estimates drift). Long-context and 1-hour cache-write rates need rows or a stated error.

**4. Review minutes make agents look cheap.** Forge events miss reading the brief, local testing, accept and triage time, answers to a `waiting` run, human commits on the agent's branch and reverts after the window. A Solo founder who merges without a review event shows 0 minutes. *Fix:* label the line "forge-visible minutes, a floor"; show the count of merges with no review event and the count with human commits; restate a past week when a revert lands. Owner question 2: do not publish until spike 2 calibrates, and never dollars without minutes and the excluded 40–60%.

**5. The client pays its own bill.** If the factory key shares a provider workspace with the client's developers, the factory undercounts and the provider backstop cuts steps mid-run. Seat or subscription plans have no per-token price. *Fix:* require a dedicated key and workspace for the factory; v1 supports metered API billing only; the account holder is the only one who raises the cap. Close owner question 1 before accepting.

**6. Caching between runs.** The draft covers provider prefix caching only. A gateway [S-418] with response or semantic caching (S-412 praises it) would hand run A's output to run B: security invariant 1 broken, and a poisoned answer persists. *Fix:* one line: gateway response and semantic caches are off, checked at start; the provider cache is scoped by the dedicated workspace of issue 5.

## Minor

7. The model map must sit on an always-human path; say so.
8. On the 1st (UTC) the whole queue restarts at once; state that `maxOpenPRs` and worker count bound it.
9. p95 of ten items is the maximum; say "the highest passed item" under 20.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Unasked runs stop at | 80% | 80% | 80%, per app in own reports |
| Day notice | 10% of month | 10% | 5% |
| Key | Dedicated, client's account | The same | Dedicated workspace, contract rate |
| Invoice check | Monthly, by hand | Monthly | Client's FinOps |
| Review line | Floor, with zero-review count | The same | Plus client's own timing |
