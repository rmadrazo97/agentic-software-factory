# Cost and Routing v0 — Review C (real world and safety)

## Blockers

**1. The hard stop is weaker than stated (value 5).**
- *Scenario:* a fooled agent starts eight subagents, each asking for a maximum-length response. Usage is known only when a stream ends (telemetry spike 1), so all eight pass the check. S-408 says overshoot is one response "plus anything still-running subagents spend"; the draft keeps only the first half.
- *Scenario:* spike 1 fails. The fallback stops the step "by the timeout path": invariant 1 is then false, yet values row 5 says pass.
- *Fix:* check the sum when a request **starts**; cap concurrent model calls per proxy (ours: 4); state overshoot as concurrent calls × the largest response price. If spike 1 fails, record a values exception.

**2. The monthly cap, hit on day 3, blocks the urgent fix.**
- *Scenario:* a scheduled lane loops across many items, each run inside its own cap. "A loop ends at the run cap" holds per run, not per factory. The month is spent by day 3; the founder's production fix waits behind 40 maintenance runs, because "queue order is kept".
- *Fix:* at 80%, stop **every run no person asked for** (schedule, agent-raised, replay), not only replays. On resume, human-accepted items go first. Add one notice when a day spends over 10% of the month.
- Budget-queued rows outlive their brief text (30 days, decision 27): cancel them after 14 days, into the digest.

## Major

**3. Prices change mid-month.** `prices` is "dated", but nothing says when a call is priced. Recomputing moves the month total and can trip or lift the cap. A model ID with no price row costs $0, so no cap fires. *Fix:* price each call once, when logged, and store the dollars; a run whose model ID has no price does not start; one digest line compares the count with the provider invoice (S-408: estimates drift).

**4. Review minutes make agents look cheap.** Forge events miss local testing, triage, human commits on the agent's branch and reverts after the window. A Solo founder who merges with no review event shows 0 minutes. *Fix:* label the line "forge-visible minutes, a floor"; show merges with no review event and with human commits; restate a past week when a revert lands. Owner question 2: publish nothing before spike 2, and never dollars without minutes and the excluded 40–60%.

**5. The client pays its own bill.** If the factory key shares a provider workspace with the client's developers, the factory undercounts and the provider backstop cuts steps mid-run. Seat plans have no per-token price. *Fix:* a dedicated key and workspace; metered API billing only in v1; only the account holder raises the cap. Close owner question 1 first.

**6. Caching between runs.** The draft covers provider prefix caching only. A gateway [S-418] with response or semantic caching hands run A's output to run B: security invariant 1 is broken and a poisoned answer persists. *Fix:* one line: gateway response and semantic caches are off, checked at start; the provider cache is scoped by issue 5's workspace.

## Minor

7. Say the model map is an always-human path.
8. The p95 of ten items is the maximum; say so.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Unasked runs stop at | 80% | 80% | 80% |
| Day notice | 10% of month | 10% | 5% |
| Key | Dedicated, client's account | The same | Dedicated workspace, contract rate |
