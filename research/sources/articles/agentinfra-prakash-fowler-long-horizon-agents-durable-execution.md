# Long-horizon agents and durable execution

> **Source record**
> - **ID:** S-266
> - **Author / org:** Kiran Prakash (Director of Data and AI, Thoughtworks), published on martinfowler.com
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-11-10
> - **URL:** https://martinfowler.com/articles/durable-execution-agents.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (structured summary via fetch plus direct extraction of passages from the HTML)
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (copyrighted)

## Summary
An independent, practitioner write-up (not a vendor) of why agents that run for days or weeks need durable execution, built around a "Stock Replenisher" agent the author implemented on both Temporal and Cloudflare Workflows. Durable execution records the result of every step that touches the outside world, so after a crash the program reruns, skips completed steps and rebuilds state from the log; a wait (for a human or a supplier) is just a logged suspension that holds no process and uses no CPU, so cost scales with work done rather than wait length. The author measured wake times (14 ms in memory on Temporal, ~0.1 s on Cloudflare; ~2 s on Cloudflare and under 0.1 s on Temporal when rebuilt from the log). The second half argues durable is not the same as correct: at-least-once retries need idempotency keys, decisions go stale during waits, code changes under running workflows need parallel-change versioning, logs grow, and prompt injection is not addressed by durability.

## Detailed notes

### Work that takes weeks
- Running example: an agent restocks parts — get supplier quotes, ask a manager to approve price, place the order, track delivery. Most elapsed time is waiting.
- Agentic loop = goal, tools, state, model; the harness runs tools and updates state; the loop waits for people or external sources.
- Treat a long-horizon agent as a distributed system. Nine failure modes listed (process lost during a wait, failed remote calls, retries repeating work, concurrency, outcomes the agent doesn't see, the world changing during waits, code changes, growing history, untrusted input); a durable runtime addresses the first four, the rest need harness design.

### Durable execution
- Steps (LLM calls, ERP calls, supplier messages) are recorded in a write-ahead log; code between steps only touches local state; replay returns recorded results until the first unrecorded step runs for real. Parallel to event sourcing. Workflows = durable programs; activities = recorded steps.
- Waits suspend until a message or timeout; both are logged.
- *Process workflow* (one replenishment) vs *entity workflow* (a long-lived SKU with stable ID that starts process workflows and receives messages) — like Erlang actors, but durable.
- Retries are at-least-once; exactly-once effect needs an idempotency key that is stable across attempts and replays (the PO number).
- Temporal, Restate, Inngest, DBOS and Cloudflare Workflows all implement the pattern. Mapping: Temporal — entity as long-running workflow, child workflows, `execute_activity`, `wait_condition`, `continue_as_new`; Cloudflare — entity as a Durable Object with its own storage, `runWorkflow`, `step.do`, `step.waitForEvent`, no `continue_as_new` needed. Restate/Inngest/DBOS: "equivalent primitives", no details.
- Compute while waiting: a waiting workflow used no CPU on either platform; in-memory wake 14 ms (Temporal) / ~0.1 s (Cloudflare); rebuild from log ~2 s (Cloudflare) / <0.1 s (Temporal), growing with log length; a wake used tens of ms of CPU. Snapshots or `continue_as_new` cap replay cost.

### Durable is not the same as correct
- Unseen outcomes: a call can succeed remotely while the agent records failure → duplicate order; mitigate with saga-style compensation (`cancel_order` tool).
- Stale decisions: expiry dates on decisions, re-check facts before irreversible actions, approve ranges, enforce checks deterministically in the tool rather than in the prompt.
- Code change under running tasks: replay runs new code on old logs; use parallel change (new rule for new workflows, let old ones finish). Behaviour differed: Temporal silently continued the old order; Cloudflare failed the new check.
- Memory: logs grow without bound, but the model only sees what the harness puts in context; tiered memory (MemGPT/Letta) with memory access as a logged step.
- Untrusted text: restrict tools, accept approvals only from the manager, route out-of-range values to a human; durability doesn't help.
- Conclusion: use domain expertise for trade-offs; treat agents as distributed systems; most effort goes into integration with systems of record; provide clean, governed context.

## Key quotes
- "It helps to think of a long-horizon agent as a distributed system." (What can go wrong)
- "A waiting workflow used no CPU on either." (Durable execution, footnote on measurements)
- "the receiver must recognise repeats using an idempotency key, which the harness must keep the same on every attempt and replay." (Retrying failed calls, at least once)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Durable agents can wait hours/days without holding compute (Ronacher, S-010) | Measured: waiting workflows used no CPU on Temporal or Cloudflare; wake in ms–seconds | ✅ confirmed |
| Durable execution makes agents reliable | Only for crash/retry/wait failures; stale decisions, unseen outcomes, versioning and prompt injection need explicit design | ⚠️ differs (necessary, not sufficient) |

## Relevance to our framework
- **(a) Factory deployment:** the factory's *orchestration state* (a run waiting on human approval, CI, or another agent) should live in a durable workflow, not in a live process or sandbox; then the factory can be one small service plus a database at every client size.
- **(b) Agent sandboxes:** split the two layers. The control loop (what step we're on, what we're waiting for) is durable and costs nothing while waiting; the sandbox (filesystem, booted app) is suspended or destroyed during long waits and rebuilt/restored on wake. This is cheaper and more portable than keeping sandboxes alive.
- **(c) Booting client apps:** treat "boot app and run tests" as an idempotent, retryable step with a stable key per run, so replay doesn't double-deploy.
- **(d) Thin and vendor-neutral:** the pattern is implemented by several engines (Temporal, Restate, Inngest, DBOS, Cloudflare); keep our harness logic engine-agnostic and pick the thinnest engine per tier. Adopt the article's correctness rules (idempotency keys, expiry on approvals, deterministic checks in tools, parallel-change versioning) as factory design rules regardless of engine.
