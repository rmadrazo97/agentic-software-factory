# DBOS Transact: lightweight durable workflows built on Postgres (README + architecture docs)

> **Source record**
> - **ID:** S-269
> - **Author / org:** DBOS, Inc.
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** README and docs current at retrieval (2026-11-29); LICENSE copyright 2024
> - **URL:** https://github.com/dbos-inc/dbos-transact-py (+ https://docs.dbos.dev/architecture)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the README feature sections and LICENSE (fetched raw); 🟡 architecture page read via fetch summary with verbatim quotes; the durable sleep/messaging tutorials were not read
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (library is MIT-licensed; docs quoted briefly)

## Summary
DBOS is the thinnest durable-execution option we found: an MIT-licensed library (Python here; other languages exist) that checkpoints workflow inputs and step outputs into Postgres, with no separate orchestration server. After a crash, any process connected to the same database resumes workflows from the last completed step; durable queues, scheduling, notifications and programmatic workflow management (list, restart, fork from a step) are all Postgres tables. That makes "factory = one container + Postgres" possible at every size. The catch for idle-heavy agents: suspending a workflow during long sleeps or message waits "so they use no resources" is listed as a feature of the commercial Transact Enterprise extension (via the DBOS Conductor service), along with sharding and auto-upgrade of in-flight workflows; the open-source docs we read do not make that claim.

## Detailed notes

### README (dbos-transact-py)
- "Lightweight durable workflows built on top of Postgres"; entirely contained in the open-source library, no extra infrastructure.
- Annotate functions with `@DBOS.workflow()` and `@DBOS.step()`; on restart, workflows resume from the last completed step. Use cases named include operating an AI agent or any app calling unreliable or non-deterministic APIs.
- Durable queues without a broker: enqueue steps or workflows, per-queue/per-process concurrency limits, timeouts, rate limits, deduplication, priorities.
- Programmatic management: workflows are rows in Postgres; a client can list workflows by status/time, inspect steps, and `fork_workflow(id, step)` to restart from a given step.
- Other features listed: exactly-once event processing, durable scheduling, notifications.

### Architecture docs
- Workflow inputs and step outputs stored in the system database; recovery re-runs with checkpointed inputs, completed steps return saved outputs. Workflows must be deterministic; non-deterministic work (DB, APIs, randomness, time) goes in steps; steps should be idempotent.
- Overhead: one write per step plus two per workflow; ~20K workflows or steps per second on a single 16-vCPU Postgres; sharding in Transact Enterprise for more.
- Distributed: many servers share one system database; queues distribute work.
- DBOS Conductor: optional control plane (HA, observability, workflow management, retention, autoscaling); servers connect outbound over websocket; Conductor is off the execution path and doesn't access your database; workflows keep running if the connection drops. The page doesn't say whether Conductor can be self-hosted.
- Transact Enterprise ("commercial extension"): sharding, auto-upgrade of workflows to new versions, suspending workflows during long sleeps or waits, external storage for large objects, workflow archiving to Parquet.

## Key quotes
- "DBOS is entirely contained in this open-source library, there's no additional infrastructure for you to configure or manage." (README)
- "There's no separate orchestration server and no infrastructure required besides Postgres." (architecture docs)
- "Suspend workflows during long sleeps or waits for messages, so they use no resources until they wake." (architecture docs, Transact Enterprise features)
- "a DBOS application using a single 16-vCPU Postgres server can sustain a throughput of 20K workflows or steps per second." (architecture docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Durable execution needs a separate orchestrator service (implicit in Temporal-style designs) | DBOS runs in-process with Postgres only | ⚠️ differs (a library-only option exists) |
| Durable waits cost no compute in any engine | DBOS lists zero-resource suspension during long waits as a commercial Enterprise feature | ⚠️ differs (open-source behaviour not documented in what we read) |

## Relevance to our framework
- **(a) Factory deployment:** best fit for "least infrastructure": the factory service embeds DBOS and needs only Postgres, which also stores factory state — same shape on a laptop, a VPS, or a client cluster (managed Postgres). Graduate to Temporal (S-267) only if a client needs its scale or already runs it.
- **(b) Agent sandboxes:** DBOS holds the run's control state; sandboxes are claimed/suspended/destroyed as steps. Because zero-resource suspension of waiting workflows is an Enterprise feature, verify how open-source DBOS handles thousands of concurrently waiting runs (held in-process vs recovered on demand) before relying on it for multi-day human waits.
- **(c) Booting client apps:** "boot app", "run tests", "collect evidence" as idempotent steps; `fork_workflow` from a step is a cheap way to re-run verification after a fix.
- **(d) Thin and vendor-neutral:** MIT library, Postgres-only, no SaaS required (Conductor optional). Pricing: open core (Enterprise/Conductor commercial, prices not read). Maturity: younger than Temporal, single-company project.
