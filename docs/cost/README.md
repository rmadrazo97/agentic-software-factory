# Cost and Routing

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Closes "Cost per change and token budgets" (Q4) and "Benchmarks and model routing" (Q31). Research: S-408 to S-421, S-029 (S-410, S-411, S-414 to S-417 and S-420 are partial reads). Fits F-006, [agents](../agents/README.md), [telemetry](../telemetry/README.md), [delivery](../delivery/README.md), [security](../security/README.md), [runtime](../runtime/README.md) and the [factory-as-code spec](../factory-as-code/README.md). "Ours" marks a default with no source; *(spike)* marks behaviour not yet proven.

## Summary
The service counts what every run spends on model calls, outside the sandbox, and stores it in the run log. Each run has a hard dollar cap. The factory has one monthly cap, with its last fifth reserved for work a person asked for. No model is ever free. Routing is fixed: one tier, one model ID, no router, no fallback. The benchmark is the client's own replay. This design defines two inputs, model cost and review minutes per accepted change; [delivery](../delivery/README.md) owns the heartbeat. Spec delta: none. New surface: two model-map keys, two token counts, two reason values, three event lines, three invariants.

## Service vs skill
**The service** counts, prices, stores and stops. **Skills** decide no spend. **People** set prices, limits and the monthly cap, by pull request.

## The two inputs
Per app, with lanes as a breakdown; window and minimum count (10) are delivery's.

```
model $ per accepted change    = Σ priced calls of every run for the app ÷ accepted changes
review min per accepted change = Σ review minutes on the app's pull requests ÷ accepted changes
```

| Term | Rule |
|---|---|
| Accepted change | A work-item key with a merged pull request, not reverted in the window |
| Runs counted | All: failed, cancelled, limit-stopped, the `core:verify` step, runs with no work item. "Failed and discarded runs are still cost" [S-412]. Replay spend is shown apart (agents) |
| Priced call | Tokens (input, output, cache read, cache write) from the run's proxy log × the price row in force. Priced **once, when logged**; the dollars are stored and never recomputed |
| Review minutes | Forge review events on the pull request, grouped into sessions (ours: gaps up to 10 minutes) *(spike 2)*. Labelled "forge-visible minutes, a floor": local testing and triage are missed |

Not counted: sandbox hosts, the telemetry plan, our fee; elsewhere such costs are 40 to 60% of spend [S-412], and the detail view says so. Where Langfuse's prices differ, the run log governs.

## Where spend is counted and kept
- **Counted at the run's proxy**, which sub-agents share: model and `usage` per call, from the proxy log *(telemetry spike 1)*.
- **Kept in the run log.** Each priced call adds tokens and dollars to the run's row in Postgres. Caps and the two inputs read these rows, never traces (decision 26) and never telemetry's droppable queue.
- **The model map is protected.** Tiers, provider and plan, `retiresOn`, `prices` and `monthlyBudgetUsd` are one file, read only from the control repo's protected branch under `.factory/**`. The built-in always-human rule covers it: no new path rule, no spec field. It stays deployment config, not a manifest kind. Agents' write-once rule covers tier → ID only.
- **Unpriced models fail closed.** A run whose tier maps to a model ID with no price row does not start. A call to any other unpriced ID (a harness's helper model) is priced at the highest row in the table. Nothing costs $0.

## Budgets
**Per run.** `limits` are unchanged. The harness's own budget flag is a courtesy stop [S-408].

| Proxy mode | Hard stop for `maxBudgetUsd` | Worst case |
|---|---|---|
| **Usage** (spike 1 passed for the provider) | The run's sum is checked when a model call **starts**; at the cap the call is refused. At most 4 calls run at once per run (ours; Envoy's connection limit) | Cap + 4 × the largest call price. Sub-agents cannot widen it [S-408] |
| **Count** (the default until spike 1 passes) | The proxy counts calls without reading bodies. The run gets 2 calls per `maxTurns` (ours); then calls are refused. `timeoutMinutes` holds as before | Calls × the largest call price, printed at start. Dollars shown are harness-reported, as evidence |

- If a live route cannot be closed *(spike 1)*, the service ends the step by the timeout path.
- **At the stop** the commits are exported (runtime). Before a pull request has green checks the run ends `failed` with `factory.reason: limit` and goes to the digest with branch, spend and run log; nothing retries it with a higher cap. A limit **after** green checks keeps the pull request: `factory/verify` stays unset, so it gets full review (agents).
- **Sizing (ours).** After a replay of ten items or more, lower the cap to the highest cost of a passed item, rounded up. It only lowers: the current cap censors the sample.

**Per month.** `monthlyBudgetUsd` counts every call on the factory's key, replays included, per calendar month (UTC).

| Spend | The service |
|---|---|
| A day over 10% of the month (ours) | One notice |
| 80% | One notice. From here only runs with a human-accepted brief, or from the `alert` trigger, start. Scheduled, update, CI-failure and replay runs queue with `factory.reason: budget` |
| 100% | No run and no step starts. Running steps finish inside their own limits. The notice names the one-line change that raises the cap |
| Resume | A person raises the number, or the month ends. Human-accepted items go first, by accept time. Budget-queued runs are cancelled into the digest after 14 days (ours) |

- The reserved fifth is the priority path: a looping scheduled lane stops at 80% and the founder's urgent fix still runs.
- **Sizing.** After 30 days, 120% of the measured month, with notices at 80% and 100% [S-412].
- **In count mode** dollars are not truth, so the provider's spend cap (security) is set **at** the monthly cap and is the hard stop. In usage mode it sits above, as the backstop.

**Keys and plans.**
- The factory's key and provider workspace are dedicated: nothing else spends on them. A shared key undercounts and lets the provider cap cut steps mid-run.
- Lane runs use metered commercial terms (compliance). On a flat-rate plan the caps count at list price: they bound use, not money, and delivery labels the number.
- `session` work on a person's own tool does not pass the proxy. It is not counted and not capped: it is that person's seat.
- The owner's PoC lanes on route `seat` (decision 47) do not pass the proxy either: invariants 1 to 3 do not hold for them, a recorded values exception. Plan limits, `timeoutMinutes`, `maxTurns` and a daily run cap bound use, not money ([model access](../model-access/README.md)).

## Caching and batch
Prompt caching stays on as the harness ships it, default TTL: in an agent loop the cache-read price drives cost [S-409, S-029]. **A gateway's response or semantic cache is forbidden**: it would hand one run's output to another (security 1). It is a deployment-checklist line *(unverified: no start-up check)*. No batch in v1: every call sits inside a harness loop.

## Routing and benchmarks
- **Fixed tiers.** Lane → agent → runner → tier → one model ID (agents). Cheaper work is another runner, added after a replay.
- **No router.** On coding agents no learned router beat always using the strongest model [S-416], and a router would let a model choose the model (value 5).
- **No silent fallback.** The service writes harness config with fallback chains off [S-420] *(agents spike 3 for the other harnesses)*; a gateway maps each tier to one ID [S-418]. A stray call is counted and priced, not hidden.
- **Escalation: not built.** A fixed-rule cascade saved 16% of compute at 1.6 to 2 times the wall time [S-417]. Reopen on a named client need.
- **Benchmarks.** The client's own `replay` ([agents](../agents/README.md), Scoring), which gains two columns: cost of failed items and the highest cost of a passed item. No public ranking is used.

## Invariants
Existing: security 1 and 6; agents 2; telemetry 1 to 3; runtime 7; decision 26. New:
1. A run's spend is summed by the service from the proxy log, priced once per call and stored on the run row. Nothing a sandbox reports lowers it or extends a cap.
2. At `maxBudgetUsd`, or the call count in count mode, the run's next model call is refused. Past the monthly cap no step starts.
3. No model call is free: no price row, no start.

## Defaults per size
Dollar figures are ours, until measured.

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Run limits | 40 turns, $6, 30 min | 60 turns, $10, 45 min | From replay, per lane |
| Monthly cap, first month | $300 | $1,500 | $5,000 |
| After 30 days | 120% of the measured month | The same | The same, reviewed quarterly |
| Day notice | 10% of the month | 10% | 5% |
| Key | Dedicated; the account holder is security's question 1 | The same | Dedicated workspace, contract rate in `prices` |
| Routing | One runner | A second after a replay | Per lane, each after a replay |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, named uses | Pass: `prices`, `monthlyBudgetUsd` (the caps cannot work without them); cache-read and cache-write counts; reasons `limit` and `budget`; three event lines (day, 80%, 100%); three invariants. Named use: Q4, Q31, F-006 |
| 2 | Own tool, every door | Pass: notices reach every door; caps are edits in git |
| 3 | Vendor by configuration | Pass: tiers and a price row per model ID; no vendor's budget feature |
| 4 | Borrowed parts | Pass: Envoy, harness flags, Postgres. Review minutes are ours, held as spike 2 |
| 5 | Holds if the agent is fooled | Pass: count, store and stop are outside the sandbox in both modes; count mode is looser, not softer |
| 6 | Finishes alone; widening human-merged | Pass: limits and the model map are always-human paths. At the cap the run queues (tension: autonomy vs safe) |
| 7 | Non-engineer | Pass |
| 8 | Evidence from a run | Pass: a stopped item arrives with branch, spend and run log |
| 9 | Client owns | Pass: prices, caps and sums live in the client's git and run log |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Heartbeat lines duplicate delivery | A, B | Cut. Two inputs defined here; event lines only | Delivery is the heartbeat's only home |
| Review minutes | B vs C, delivery | Kept as an input, labelled a floor, spike 2 | Delivery number 7 uses it |
| Hard cap if `usage` cannot be read | A, C | Count mode: call cap, timeout, provider cap at the monthly cap; the default until the spike passes | Fails closed; value 5 holds without an exception |
| Sub-agents and overshoot | C | Check at call start; 4 concurrent calls | Overshoot is bounded and printed |
| Spend in a droppable queue | A | Priced sums on the run row | Traces are never read back |
| Model map unprotected | A, C | Read from the protected branch under `.factory/**` | No new field or path rule |
| Unpriced model costs $0; price changes | C | No start; highest row; priced once when logged | Fail closed; month totals never move |
| Day-3 exhaustion | C | Last 20% reserved for accepted briefs and alerts; they resume first | A stated priority, not queue order |
| "No new replay at 80%" | B | Folded into the 80% rule | One rule |
| Shared keys, seat plans, `session` | A, C | Dedicated key; list-price label; sessions uncounted | The cap must mean one thing |
| Gateway caches | C | Forbidden | Security 1 |
| `failed` at the limit | A | Only before green checks | Matches agents |
| One model ID at the proxy | A, B | Cut; stray calls counted and priced | Not a cost rule; helper models would break |
| Invoice comparison line | C | A month-end check by a person | Harness and list-price estimates drift [S-408]; no invoice reader |
| p95 sizing; tokens-per-minute alarm | A, C | Highest passed cost, lowers only; no alarm, the day notice instead | The sample is censored; both are ours, not S-410 or S-412 |
| Wrong citations and fields | A | Removed: cache-break claim [S-408], "rarely pass" [S-410], region in `dataBoundaries`, `maxLines`, the six-term equation [S-029]. S-417 restated | Sources did not say it |
| Service-vs-skill table, reference prices, batch, fast tier | B | Cut or one line | Restated other sections |

## Spikes and follow-ups
- **Spike 1** (telemetry's): Envoy reads streamed `usage` and closes one route on a live proxy. **Spike 2:** review minutes against a week of hand-timed reviews.
- One line each, applied in [round 4](../decisions/README.md): agents (two replay columns); telemetry (two cache counts on `generation`); spec (the model map's path under `.factory/`).

## Owner questions
1. Who holds the model account and pays the bill: security's question 1.
2. Do we publish our own cost per accepted change as a sales reference? If so, only after spike 2, and never dollars without minutes.
