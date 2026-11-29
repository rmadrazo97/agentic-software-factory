# Fly.io: Machine suspend and resume (reference) + Sprites docs (overview, Lifecycle and Persistence, Services, Keeping a Sprite Running, Checkpoints)

> **Source record**
> - **ID:** S-257
> - **Author / org:** Fly.io
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents, undated; the suspend page says suspend has been available in all regions since July 2024
> - **URL:** https://docs.fly.io/reference/suspend-resume ; https://docs.fly.io/sprites (and `sprites/concepts/lifecycle.md`, `sprites/concepts/services.md`, `sprites/keeping-sprites-running.md`, `sprites/concepts/checkpoints.md`, index at https://docs.fly.io/llms.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the four Sprites concept pages were read as Markdown; the suspend reference and the Sprites overview were read via a summarising fetch. Not read: Sprites pricing, networking and connectors pages, the Machines API reference
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (copyrighted)

## Summary
Fly.io offers two layers. **Fly Machines** are Firecracker VMs that can be **suspended** (full VM snapshot: CPU registers, memory, open files) and resumed in a few hundred milliseconds instead of a 2+ second cold boot; the Fly Proxy can suspend idle machines and wake them on requests. Suspended machines pay storage only. **Sprites** are a newer product built for agents: persistent, hardware-isolated microVMs with a 100 GB ext4 disk that is continuously synced to object storage, 8 vCPUs, billed per second only while active. After about 30 s idle a Sprite goes **warm** (VM suspended, processes frozen, wake in 100–500 ms) and later **cold** (memory dropped, wake in 1–2 s, services restarted). A **Tasks API** holds a Sprite active during long agent runs, **Services** restart processes after cold wakes, and **Checkpoints** give copy-on-write filesystem save points an agent can create and restore itself.

## Detailed notes

### Machines suspend/resume (reference page)
- Suspend takes a Firecracker snapshot; resume continues without an OS reboot, typically in a few hundred ms (cold start of common apps: about 2+ s).
- Triggers: `fly machine suspend`, the Machines API (a machine can suspend itself through the `/.fly/api` socket), or Fly Proxy autostop with `auto_stop_machines = "suspend"` (idle machines suspended, woken by requests).
- Requirements: up to 2 GB memory (larger discouraged because suspend is slower), no swap, no schedule; suspending many machines at once is discouraged.
- Caveats: snapshots are **not guaranteed** to persist (may be discarded after deploys, host migration, maintenance); some logs may be lost; clock lags until NTP; connections may look alive after resume though peers closed them (use reconnect, pools, retries).
- Billing: suspended = stopped = storage only; volumes billed in all states; suspended machines still reserve regional capacity.

### Sprites: lifecycle and persistence
- **Active** while there is a command, a session producing output, an open TCP connection to the Sprite URL or a service handling traffic; billed for compute.
- After about 30 s idle: **warm** (suspended; compute billing stops; wake 100–500 ms with processes intact) → eventually **cold** (VM stopped; memory dropped; wake 1–2 s, processes start fresh). The user does not choose or see the transition.
- Open TCP connections drop on any pause.
- Persistence: an ext4 disk backed by a hot NVMe cache and durable object storage, synced continuously (not a snapshot at hibernation). 100 GB per Sprite, not autoscaling yet; billed for bytes written (TRIM-friendly).
- Resources: 8 vCPUs fixed; memory managed by the platform and able to scale under pressure.

### Services
- `sprite-env services create` defines processes the runtime owns: started at boot in dependency order (`--needs`), restarted on crash, restarted after a cold wake, resumed in place after a warm wake.
- One service may own the Sprite's HTTP port (`--http-port`); a request to an idle Sprite wakes the VM and starts that service ("no traffic, no compute bill"). Other services run alongside on other ports.

### Keeping a Sprite running (Tasks API)
- A task is a hold on the current run via `/.sprite/api.sock`; while any task is live the Sprite stays active. Maximum one hour per task, so long agent runs use a heartbeat (e.g. 5-minute expiry refreshed every minute) that expires on crash.
- Intended for background coding agents (Claude Code, Codex), queue workers, anything holding outbound connections. Services and tasks compose: a service launches the agent, the agent holds a task while working.

### Checkpoints
- Copy-on-write snapshots of the writable overlay (not memory, not the base image), taken without interrupting work; sequential IDs `v0, v1, …`; restore replaces the overlay and restarts the environment (destructive; checkpoint first).
- The last five checkpoints are mounted read-only under `/.sprite/checkpoints/` for diffing; the platform also takes hidden automatic checkpoints.
- Agents can checkpoint and restore from inside the Sprite (`sprite-env checkpoints …` or the socket API): "snapshot before a risky step, restore if it fails".

### Integrations (index only)
- The docs index lists a remote MCP server, plugins for several coding agents, SDK adapters (OpenAI Agents SDK, Google ADK, Pydantic AI and others), Claude Managed Agents and Cursor self-hosted machines, and "connectors" that call GitHub or other APIs through a gateway without the Sprite holding the token.

## Key quotes
1. "Suspended machines cost the same as stopped machines: storage only." (Machine suspend and resume, via summarising fetch)
2. "Compute comes and goes. Your filesystem stays." (Sprites, Lifecycle and Persistence)
3. "The next request resumes it in 100–500ms, and processes pick up mid-thought, exactly where they were." (Sprites, Lifecycle and Persistence, warm)
4. "Open TCP connections drop on the pause, even on warm." (Keeping a Sprite Running)
5. "While at least one task is live, the Sprite runs." (Keeping a Sprite Running)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) Fly.io Machines support suspend | Firecracker snapshot suspend/resume, autostop via proxy, storage-only billing, ≤2 GB recommended, snapshots not guaranteed | ✅ confirmed with limits |

## Relevance to our framework
- **(a) Factory deployment.** Fly Machines + Proxy autostop is a thin way to host the factory's own headless service for a startup (scale-to-zero, wake on webhook). Not self-hostable.
- **(b) Agent sandboxes.** Sprites encode the exact idle model we need and name its parts: idle detection, a warm (memory) tier, a cold (disk) tier, an explicit **keep-alive lease** for in-progress work, and **runtime-owned services** that come back after a cold wake. Our runner should adopt the same lease pattern (heartbeat with short expiry) instead of fixed timeouts, and must assume outbound connections (model streams, MCP) break on any pause.
- **(c) Booting client apps.** Define each app service as a runtime-owned service with dependencies and one HTTP entry port; checkpoints before migrations or risky test runs give cheap rollback inside the sandbox.
- **(d) Vendor neutrality.** Proprietary (Fly.io); fixed 8 vCPU / 100 GB shape; strong as a Line A backend, irrelevant for Line B. Maturity: Machines suspend GA since 2024; Sprites newer and still changing (storage migration page exists).
