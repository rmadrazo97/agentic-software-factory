# Cost and Routing — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Closes scope items "Cost per change and token budgets" (Q4) and "Benchmarks and model routing" (Q31). Research: S-408 to S-421, S-388 to S-393, S-029, F-006. Partial reads: S-410, S-411, S-414 to S-417, S-420, S-389 to S-393. Builds on [agents](../agents/README.md), [telemetry](../telemetry/README.md), [factory-as-code](../factory-as-code/README.md), [identity](../identity/README.md), [security](../security/README.md), [runtime](../runtime/README.md) and the [decision log](../decisions/README.md). It points to their invariants and does not repeat them. *(spike)* marks behaviour not yet proven; "ours" marks a default with no source.

## Summary
The factory reports one unit: **cost per accepted change**, as model dollars and review minutes, per lane and trigger. Failed and abandoned runs count. Every run has a hard dollar cap, counted **outside the sandbox** from the proxy log; the harness's own flag is a courtesy stop. The factory has one monthly cap: at the cap it **starts nothing new and kills nothing**. Routing is fixed: lane → agent → runner → tier → one model ID. There is no learned router and no fallback to another model. The benchmark is the client's own `replay` set. Manifest delta: **none**. New surface: two model-map keys, two token counts in telemetry, four digest lines, two chat notices, three invariants.

## Service vs skill
| The service enforces (holds with no skill loaded) | Skills and people decide |
|---|---|
| Counts tokens per call at the proxy and prices them from one table | People set limits, the monthly cap and prices |
| Stops a run's model route at `maxBudgetUsd`; starts no step past the monthly cap | People raise a cap or wait for the month |
| Lets a run call one model ID only | People promote a runner after a replay (agents) |
| Writes the cost lines of the digest | Skills keep changes small (`core:plan`, Policy `maxLines`); they decide no spend |

## Cost per accepted change
Per class (lane × trigger, optionally app) and window, with the **same window above and below the line** [S-413]:

```
model $ per accepted change   = Σ model cost of every run in the class  ÷  accepted changes
review min per accepted change = Σ review minutes on the class's pull requests ÷ accepted changes
```

"Failed and discarded runs are still cost" [S-412]; failures cost 1.2 to 2.1× a success because they run to the cap [S-410]. The two numbers stay apart: the service stores no salary. A client multiplies minutes by its own rate.

| Input | Source | Trust |
|---|---|---|
| Tokens per call: input, output, cache read, cache write | The run's proxy log (telemetry) | Truth |
| Price per model ID | `prices` in the model map: list price, dated; the client may enter its contract rate [S-408, S-410] | Config |
| Runs in the class, including failed, cancelled, limit-stopped and the `core:verify` step | Run table: `factory.lane`, `.trigger`, `.app`, work-item key | Truth |
| Accepted change | A merged pull request of a work item, not reverted in the window | Forge |
| Review minutes | Forge review events on the pull request, grouped into sessions with gaps of at most 10 minutes [S-414] *(spike 2)* | Evidence, an estimate |
| Harness cost figure | Harness result; a client-side estimate, "not authoritative billing data" [S-408] | Evidence, never used for caps |

**Not counted in v1:** sandbox hosts (a fixed cost until a rented adapter, runtime), the telemetry plan, our fee. They can be 40 to 60% of spend elsewhere [S-412]; the digest says so in one fixed line. Replay spend is shown apart (agents). Vendor seats are not a per-change cost [S-411].

**Reference points, never targets:** $0.28 to $89 of tokens per merged pull request across 200 companies; $29 at a four-person agent team [S-413]; about 40 reviewer minutes per change before AI, rising about 90% as pull requests grow [S-414].

## Budgets
**Per run.** `limits` are unchanged. Each limit has one enforcer outside the sandbox where one exists.

| Limit | Courtesy stop | Hard stop |
|---|---|---|
| `maxBudgetUsd` | The harness's native flag, written by the service, set to the run's remaining budget at each step [S-408] | The service sums the run's priced calls from the proxy log; at the cap the proxy refuses the model route *(spike 1)* |
| `maxTurns` | Harness flag | None; dollars and time bound it |
| `timeoutMinutes` | — | The service (runtime) |

- At the hard stop the harness gets two minutes to exit (ours). The service exports the commits as after any step, and the run ends `failed` with reason `limit`. The item goes to the digest with its branch, spend and run log. Nothing retries it with a higher cap.
- Overshoot is at most one response [S-408]. Limits are set once per run: changing them mid-run breaks the prompt cache [S-408].
- **Sizing.** Start from the table below. After the first replay of ten items or more, set `maxBudgetUsd` to the **p95 cost of passed items**, rounded up: the cap should sit just above the successful tail, because runs that reach it rarely pass [S-410]. A change is a `.factory/**` pull request, bounded by `ceilings.maxBudgetUsd`.

**Per month, factory-wide.** One number, `monthlyBudgetUsd`, in the model map beside the provider and plan it spends on. It counts every call made with the factory's model key, replays included, per calendar month (UTC).

| Spend | The service |
|---|---|
| 80% | Chat notice and digest line; starts no new replay [S-412] |
| 100% | Starts no run and no step. Running steps finish inside their own limits and their commits are exported. Runs stay `queued` or `waiting` with reason `budget`: rows in Postgres, no sandbox, no cost. One chat notice |
| Resume | A person raises the number, or the month ends. Queue order is kept |

- Worst-case overshoot is concurrent sandboxes × `maxBudgetUsd`, both already capped.
- The provider's own spend cap (security) stays as the backstop, set above this one. It cuts calls mid-step, so it should never be the first to fire.
- **Sizing.** Start from the table below; after 30 days, set it to 120% of the measured month [S-412].
- No tokens-per-minute alarm: a loop ends at the run cap [S-412].

**Why no manifest field.** The cap belongs to the provider account, like `retiresOn`, not to a lane or app. A pack could not set it sensibly, and it widens no agent's rights. The model map is a file in the client's git, edited by people. A `ceilings.maxMonthlyBudgetUsd` would add a field, a merge rule and a run-time gate for the same effect.

## Caching and batch
- **Prompt caching: on, as the harness ships it.** In an agent loop the cache-read price (2.5 to 10% of input), not the input price, drives cost [S-409, S-029]. The proxy adds a header and never rewrites a body, so prefixes stay stable. One model per run keeps the cache warm [S-419].
- **Default TTL only.** A resumed run is a new sandbox with no session (runtime), so a long TTL at 2× write price [S-409] buys little.
- The digest shows the cache-read share of input tokens. This needs the two cache counts on each `generation`: numbers only, inside telemetry invariant 2.
- **Batch: none in v1.** Half price [S-409], but every model call sits inside a harness loop, replays included, and harnesses do not use batch endpoints. Reopen for a single-call job nobody waits on.
- No "fast" tier (about 2×) and no regional uplift (about 10%) unless `dataBoundaries` needs it [S-409].

## Routing
- **Fixed.** A lane names an agent; the agent's runner names one tier; the tier maps to one model ID (agents). The leading harness routes the same way: by role, in configuration [S-420].
- **No learned router.** On coding agents no router beat "always the strongest model" [S-416], and the best public router scored 1.5 to 18.8 points under the best single model on five benchmarks [S-419]. The classic savings were measured on chat, not code [S-415]. A router would also let a model choose the model (value 5).
- **No silent fallback.** The service writes the harness config with fallback chains off [S-420]. A gateway, where a client uses one, maps each tier alias to one model ID [S-418]. The run's proxy refuses a call that names any other model *(spike 1)*, so a subagent cannot pick one either.
- **Cheaper work = another runner**, added after a replay (agents): for example maintenance on a smaller tier. Higher reasoning effort is not assumed to help: it did not in 21 of 36 runs [S-410].
- **Escalation: not built.** The one pattern with coding evidence is a fixed-rule cascade: cheap runner first, restart on the strong one after a limit or failed checks. It kept quality and saved 16% of compute, at about twice the wall time on escalated items [S-417]. We add it only when a client asks **and** a replay shows the pair costs less per passed item than the strong runner alone, with no unread regression. Its shape is then one optional Lane field naming one runner, one step, both passes charged to the item. Until then: no field.

## Benchmarks
The client's own replay set, graded by held-out tests ([agents](../agents/README.md), Scoring). Public rankings do not transfer: the harness moves results as much as the model [S-392, S-393], most public cost–accuracy steps are statistically unresolved, and published costs can be off by 11.7× [S-416]. This design adds no benchmark and no score.

## Heartbeat
Four lines in the weekly digest, each linking to its runs. Under five accepted changes a class shows totals only.

| Line | Content |
|---|---|
| Cost per accepted change | Model $ and review minutes per class, with the count |
| Month | Spend against `monthlyBudgetUsd`; replay spend apart |
| Waste (F-006) | Share of spend on runs that did not merge, by reason: limit, failed checks, closed, cancelled |
| Efficiency | Runs stopped at a limit, by limit; cache-read share |

Uber's six-term equation [S-029] is the drill-down, in the backend's views: items × runs per item × calls per run × tokens per call × price. No per-person ranking: heavy users spent 10× the tokens per pull request for 2× the output [S-413].

## Invariants
Existing: security 6; agents 2 and 3; telemetry 1 to 3; runtime 7. New:
1. A run's spend is counted by the service from the proxy log. At `maxBudgetUsd` its model route closes; nothing a sandbox reports extends it.
2. Past the monthly cap no step starts. A budget never destroys a sandbox before its commits are exported.
3. A run's proxy accepts one model ID.

## Defaults per size
Dollar figures are ours, starting points until measured.

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Run limits, development | 40 turns, $6, 30 min | 60 turns, $10, 45 min | From replay p95, per lane |
| Run limits, maintenance | 40 turns, $6, 30 min | The same | From replay p95 |
| Monthly cap, first month | $300 | $1,500 | $5,000, then per app in the client's own reports |
| After 30 days | 120% of the measured month | The same | The same, reviewed quarterly |
| Routing | One runner | One; a second after a replay | Per lane, each after a replay |
| Cost view | Weekly digest | Digest and Langfuse cost views | The client's own backend |
| Prices | List | List | Contract rate |

## New surface
Model-map keys `prices` and `monthlyBudgetUsd` (the per-run cap cannot be enforced, nor the month counted, without them); cache-read and cache-write counts on `generation` (cache pricing); one reason value each for `limit` and `budget` on existing states; four digest lines and two chat notices (the owner's heartbeat, F-006); three invariants. No kind, field, ceiling, component or door action.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: list above; escalation and batch are not built |
| 2 | Own tool, same actions on every door | Pass: the digest reaches every door; caps are edits in git |
| 3 | Vendor replaceable by configuration | Pass: tiers, a price table per model ID, no vendor's budget feature |
| 4 | Nothing written that a proven project provides | Pass: Envoy, harness flags, Langfuse views; ours is a sum and a comparison |
| 5 | Holds if the agent is fooled | Pass, on spike 1: count and stop are outside the sandbox |
| 6 | Finishes alone; widening needs a human merge | Pass: limits are `.factory/**`; the cap is a person's edit |
| 7 | Non-engineer, no local setup | Pass |
| 8 | Evidence from an executed run | Pass: every line links to runs; a stopped item arrives with branch and spend |
| 9 | Client holds and understands it | Pass: prices, caps and counts are in the client's git and run log |

## Follow-ups and spikes
- **Spike 1** (with telemetry spike 1): Envoy reads `usage` and the requested model, and the service can close one route on a live proxy. If not: the service stops the step at the cap by the timeout path, and the wrong-model call is counted, not refused.
- **Spike 2:** review minutes from forge events against a week of hand-timed reviews.
- Agents: the replay table adds failed-item cost and the p95 of passed items [S-410]. Telemetry: two cache counts. Security: the provider cap is the backstop. Each is one line in its document.

## Owner questions
1. Who holds the model account and sets the provider cap: the client, or us re-billed (security question 1)?
2. Do we publish our own factory's cost per accepted change as the sales reference?
