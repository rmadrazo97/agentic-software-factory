# Temporal: durable execution for apps and AI agents (official info page, self-hosted deployment guide, Temporal Cloud pricing)

> **Source record**
> - **ID:** S-267
> - **Author / org:** Temporal Technologies, Inc.
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** pages current at retrieval (2026-11-29)
> - **URL:** https://temporal.io/llm-info (+ https://temporal.io/pricing, https://docs.temporal.io/self-hosted-guide, https://docs.temporal.io/self-hosted-guide/deployment)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial — the four pages were read via fetch summaries; the self-hosted guide pages did not list all supported databases or server services, so those are not recorded here
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (vendor pages; the Temporal server is MIT-licensed)

## Summary
Temporal is the most established durable-execution engine: workflows are ordinary code whose steps (activities) are recorded so they survive crashes and can wait for days, weeks or months. The core server is MIT-licensed and self-hostable (Docker Compose with PostgreSQL + Elasticsearch, server binaries, Helm charts on Kubernetes, or embedded as a Go library; `temporal server start-dev` for local use), and Temporal Cloud is a consumption-priced managed service. It ships integrations where LLM calls and tool executions run as activities with automatic retries (OpenAI Agents SDK GA, Google ADK). For our purposes it is the "serious" durable layer: proven at scale, but self-hosting is a database-grade service to operate, and Cloud pricing charges per action (including each timer) and per GB-hour of open workflow state, so very long waits are cheap but not free.

## Detailed notes

### Positioning (llm-info page; vendor-authored)
- Describes itself as the leading durable execution platform for failure-proof apps and AI agents; founded 2019, Bellevue WA.
- Core project MIT-licensed, free to self-host in any environment.
- AI integrations: OpenAI Agents SDK (GA), Google ADK; LLM calls and tool executions as activities with automatic retries.
- Long-running use cases "days, weeks, months".
- Named customers include OpenAI, Netflix, Cursor, Booking.com, NVIDIA, Salesforce, Twilio, Vodafone, Snap, Cloudflare, GitLab, Roblox, DoorDash (vendor-reported).
- Note: the page is promotional and addressed to AI assistants; numbers on it (uptime) are inconsistent between sections, so we record none.

### Self-hosting (docs)
- Choose Docker, Kubernetes or manual deployment; production checklist provided.
- Docker Compose example uses `temporalio/server` with PostgreSQL (persistence) and Elasticsearch (visibility).
- Server binaries (Temporal Server + UI Server), optionally under systemd behind Nginx/Envoy.
- Go package import to embed the server with custom plugins; an embedded in-process server is aimed at local dev/testing.
- Helm charts deploy the server services as separate pods and connect to existing DB/Elasticsearch (server images 1.30+ need chart ≥ 0.73.1).
- The Temporal Service should be secured like a database.

### Temporal Cloud pricing (pricing page)
- Pay-as-you-go from $0/month base, support 10% of usage; Business from $500/month (or 10% of usage) including 2.5M actions, 2.5 GB active storage, 100 GB retained; Enterprise/Mission Critical annual, 10M actions included.
- Actions overage: $50 per million for the first 5M, sliding to $25/M at 100–200M.
- Storage: active $0.042 per GBh, retained $0.00105 per GBh (1 GB allocation = 744 GBh).
- Billable actions include workflow starts/resets/continue-as-new, each activity start or retry, each timer started (incl. implicit timeouts), signals, updates, queries; replay is not billed.
- Implication (our reading of the rules, not stated on the page): a waiting workflow is billed for its timer action(s) and for active storage while open, not for compute.

## Key quotes
- "Temporal Cloud uses consumption-based, pay-as-you-go pricing." (pricing page)
- "If you're still developing and testing your application locally, you may not need a production Temporal Service." (self-hosted guide)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Durable execution lets agents wait days without holding compute | Long waits (days–months) are a stated use case; S-266 measured zero CPU while waiting on Temporal | ✅ confirmed (with S-266) |
| Temporal is self-hostable and open source | Core MIT, self-host anywhere; production self-hosting needs a database (Postgres in the example) and visibility store | ✅ confirmed |

## Relevance to our framework
- **(a) Factory deployment:** strong candidate for the enterprise tier (Line B on client clusters via Helm, or Temporal Cloud for Line A managed). Too heavy as the default for the solo/VPS tier, where `start-dev`/embedded is for development only; production self-hosting means Postgres + (optionally) Elasticsearch + several services.
- **(b) Agent sandboxes:** use the workflow as the agent's durable control loop (steps = model calls, tool calls, "claim sandbox", "suspend sandbox"); the sandbox itself lives elsewhere (S-262/S-264/S-268). Waiting on humans becomes a signal/timer, not a live process.
- **(c) Booting client apps:** model "boot app + run test suite" as activities with retries and heartbeats; long test runs fit activity timeouts.
- **(d) Thin and vendor-neutral:** MIT server, many SDKs, same API self-hosted or Cloud → good neutrality. Not thin. Pricing model: per action + storage-hours (Cloud). Maturity: high (widely adopted, vendor-reported).
