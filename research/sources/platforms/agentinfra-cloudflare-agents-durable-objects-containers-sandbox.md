# Cloudflare: Agents SDK on Durable Objects, Durable Objects pricing (hibernation), Containers pricing, Sandbox SDK lifetime, Workflows `waitForEvent`

> **Source record**
> - **ID:** S-268
> - **Author / org:** Cloudflare (developer documentation)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs pages current at retrieval (2026-11-29)
> - **URL:** https://developers.cloudflare.com/agents/ (+ https://developers.cloudflare.com/durable-objects/platform/pricing/, https://developers.cloudflare.com/containers/pricing/, https://developers.cloudflare.com/sandbox/, https://developers.cloudflare.com/sandbox/concepts/lifetime/, https://developers.cloudflare.com/workflows/build/events-and-parameters/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (six docs pages, read via fetch summaries with verbatim quotes where given)
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (vendor documentation)

## Summary
Cloudflare is the SaaS reference design for idle-heavy agents: each agent instance is a Durable Object (a single-instance actor with a durable ID, its own SQLite storage and WebSockets), and idle Durable Objects that can hibernate are not billed for duration, so millions of mostly-waiting agents cost storage only. Long waits use Workflows `step.waitForEvent` (default 24 h, up to 365 days). When an agent needs a real Linux box (to run code or boot an app), the Sandbox SDK starts a Container (a microVM with its own kernel and network) managed by a Durable Object; the container is billed in 10 ms increments while running (memory and disk on provisioned size, CPU on use) and stops shortly after its Durable Object goes inactive (inactivity timeout up to 6 h), losing processes and memory; a filesystem-only snapshot (beta) can be restored for 30 days. The design cleanly separates a cheap, durable, always-addressable control object from an expensive, disposable compute box — the pattern our factory should copy — but it is proprietary and not self-hostable.

## Detailed notes

### Agents SDK (overview)
- "Each agent is a Durable Object": durable identity, local SQL storage, real-time connections; routing sends each request to the right instance; scales to "tens of millions of instances".
- `Agent` class = preset Durable Object with lifecycle (requests, alarms, WebSocket events) and capabilities (State, WebSockets, Scheduler, MCPClientManager).
- Harness runs the agent loop (Pi harness is the example); a run continues after the object is evicted (job queue on the lifecycle). Tools: durable workspace file system and code execution, sandboxed code, browser, web fetch/search, MCP, payments, Code Mode.

### Durable Objects pricing
- Duration billed in GB-s while actively running or idle in memory without being able to hibernate; each object billed at 128 MB regardless of use. Paid: 400,000 GB-s/month included, then $12.50 per million GB-s. Requests: 1M/month included, then $0.15/M (WebSocket messages counted 20:1). SQLite storage billed by rows read/written and GB stored.
- Hibernation: idle objects eligible for hibernation are not billed for duration; WebSocket Hibernation API avoids duration charges between messages; a plain `accept()` WebSocket bills for the whole connection; pending I/O can keep an object in memory (and billed) up to 15 minutes.
- Free tier: 100k requests/day, 13,000 GB-s/day, 5 GB storage.

### Containers pricing
- Billed for active run time in 10 ms increments: memory and disk on the instance type's provisioned size, CPU on actual use. Workers Paid includes 25 GiB-h memory, 375 vCPU-min, 200 GB-h disk per month. Instance types from `lite` (1/16 vCPU, 256 MiB, 2 GB) to `standard-4` (4 vCPU, 12 GiB, 20 GB). Each container has its own Durable Object, billed in addition. Charges stop once the instance sleeps. Not available on the free plan.

### Sandbox SDK and lifetime
- Two environments: Containers (full Linux, each instance a microVM with its own kernel and network, started by a Durable Object) and Dynamic Workers (untrusted JS/Python/Wasm loaded as an isolated Worker, no Linux).
- Lifetime: activity = handling a request, an alarm, a streaming response or an accepted WebSocket; code running inside the instance (builds, tests, agent tasks) does *not* count as activity. `setInactivityTimeout()` keeps the instance up to 6 hours after the Durable Object goes inactive; without it the instance stops shortly after. On stop: SIGTERM, then processes, memory and `/run` are lost. Running instances are billed for memory and disk even when idle; stopped ones are not.
- `snapshotContainer()` (public beta) saves the writable root filesystem only (not memory, processes or mounted filesystems); restore re-runs the entrypoint; snapshots expire 30 days after creation or last restore. R2 buckets can be mounted for persistent files.
- Preview URLs let a browser reach a web server inside a sandbox (details on another page).

### Workflows `waitForEvent`
- `step.waitForEvent(type, {timeout})` pauses until an event (human approval, webhook); default timeout 24 h, configurable 1 s to 365 days; on timeout the instance fails unless caught. Events sent via the binding (`instance.sendEvent`) or REST API, and buffered if sent before the step is reached.

## Key quotes
- "Each agent is a Durable Object." (Agents overview)
- "Durable Objects that are idle and eligible for hibernation are not billed for duration" (Durable Objects pricing)
- "Charges stop after the container instance goes to sleep, which can happen automatically after a timeout." (Containers pricing)
- "The default timeout for a `waitForEvent` call is 24 hours." (Workflows events)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cloudflare Durable Objects/Workflows let agents wait without paying for compute (Q8 brief) | Hibernation-eligible idle DOs not billed for duration; waits up to 365 days; containers billed only while running | ✅ confirmed |
| Sandboxes can be suspended and resumed with state | Only the root filesystem (beta snapshot); memory and processes are lost on stop | ⚠️ differs (filesystem only) |

## Relevance to our framework
- **(a) Factory deployment:** not self-hostable, so it can't be the per-client installed (Line B) runtime; it is a credible option for our own Line A managed service, and its object model is the one to mimic on other tiers.
- **(b) Agent sandboxes:** adopt the split "durable control object per run (cheap, addressable, hibernates) + disposable sandbox (billed only while running)". Note the trap: work running *inside* the sandbox does not keep it alive, so the controller must hold activity (or set the inactivity timeout) during long builds/tests. Resume = new instance + filesystem snapshot/R2, then re-boot processes — so runners must be restartable from disk.
- **(c) Booting client apps:** a container per run can host several processes and expose preview URLs; instance sizes (≤4 vCPU/12 GiB) cap how large a client stack can be booted.
- **(d) Thin and vendor-neutral:** proprietary, usage-priced (GB-s, requests, rows, 10 ms container time), mature at the DO level, Sandbox SDK and snapshots partly beta. Keep any Cloudflare backend behind our `Runner.sandbox` interface.
