# E2B: sandbox lifecycle, persistence (pause/resume), forking, auto-resume, billing and limits, BYOC, and the open-source E2B Runtime and E2B Embed

> **Source record**
> - **ID:** S-253
> - **Author / org:** E2B
> - **Type:** platform/repository: product documentation + open-source repository (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved
> - **URL:** https://docs.e2b.dev/sandbox/persistence (read as Markdown: `persistence.md`, `sandbox.md`, `sandbox/fork.md`, `sandbox/auto-resume.md`, `sandbox/snapshots.md`, `billing.md`, `byoc.md`, `template/examples/docker.md`, `llms.txt` index); https://e2b.dev/pricing ; https://github.com/e2b-dev/runtime (README, LICENSE, `embed/README.md`; reached via the old `e2b-dev/infra` path)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the listed doc pages and READMEs were read in full; the pricing page was read via a summarising fetch. Not read: the runtime's `docs/ARCHITECTURE.md`, the Embed reference and per-platform install guides, and the volumes and secrets pages (only their index descriptions)
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (docs are copyrighted; the runtime repository is Apache-2.0)

## Summary
E2B gives each agent session a Firecracker microVM that is created by **resuming a snapshot**, not by booting a kernel. A running sandbox can be **paused** (memory and filesystem saved, compute billing stops) and **resumed** later from the exact state, including running processes; paused sandboxes are kept indefinitely. Sandboxes can be set to auto-pause on timeout and **auto-resume on incoming traffic**, and a running sandbox can be **forked** into up to 20 copies from one snapshot. The whole backend (control plane, Firecracker orchestrator, in-VM agent, edge router, template builder) is open source under Apache-2.0 as **E2B Runtime**, and **E2B Embed** packages it to run on one machine (Docker Compose, Terraform on GCP/AWS/Azure, or one Kubernetes node) with the same SDK and API. This is the closest existing match to "idle for arbitrary time, wake on demand, pay nothing while idle, and self-host if needed".

## Detailed notes

### Lifecycle and persistence (sandbox.md, persistence.md)
- States: **Running** (consumes resources), **Paused** (memory and files preserved, cannot execute), **Snapshotting** (brief pause while a persistent snapshot is taken, then back to Running), **Killed** (terminal).
- `pause()` saves filesystem and memory: "all running processes, loaded variables, data". `connect()` resumes a paused sandbox. The sandbox ID can be stored in your database and used to resume later.
- **Retention:** a paused sandbox is kept indefinitely: no time-to-live, no automatic deletion; only an explicit kill removes it.
- A filesystem-only pause (`mode: 'filesystem'`) is lighter and **reboots** on resume (processes are lost).
- Edge cases are documented in detail: a pause can be refused with HTTP 503 while the node is still finishing the previous snapshot (the sandbox keeps running); a sandbox whose in-VM daemon (`envd`) is hung can be paused but then resumed only by rebooting from disk; `strict: true` refuses the pause instead.
- `connect()` only ever **extends** the timeout (to the later of the current expiry and now + timeout, default 5 minutes).
- Lifecycle on create: `onTimeout` is `kill` (default) or `pause`; `autoResume: true` wakes a paused sandbox when activity arrives (only with memory-keeping pauses). After an auto-resume the sandbox gets at least a 5-minute timeout; running commands or URL requests do not reset the timer, `setTimeout()` does.

### Forking and snapshots (sandbox/fork.md, sandbox/snapshots.md)
- `fork()` pauses the original briefly, captures filesystem and memory once, resumes the original, and boots N new sandboxes from that snapshot. Each fork has its own ID and timeout and diverges from there.
- Up to 20 forks per call through the SDKs/CLI (the runtime README says up to a hundred per request at the API level); the count must fit within the concurrency limit.
- The original's pause scales with disk changes since the last snapshot and drops active connections (WebSocket, PTY, command streams).
- Separate persistent **snapshots** capture filesystem and memory and can spawn new sandboxes.

### Limits and billing (billing.md, pricing page)
| | Hobby | Pro | Enterprise |
|---|---|---|---|
| Base price | $0 (one-time $100 credit) | $150/month | Custom ($3,000/month minimum per pricing page) |
| Max vCPU / RAM | 8 / 8 GiB | 8+ / 8+ GiB on request | Custom |
| Disk | 10 GiB | 20+ GiB | Custom |
| **Max continuous runtime** | 1 hour | 24 hours | Custom |
| Concurrent sandboxes | 10 | 100, add-ons up to 1,100 | 1,100+ |
| Creation rate | 1/s | 5/s | Custom |
| Paused retention | Unlimited | Unlimited | Unlimited |
- Max continuous runtime is the time a sandbox runs **without being paused**; pausing resets it.
- Usage is per second while running: about $0.000014 per vCPU-second and $0.0000045 per GiB-second (pricing page); disk is free. Billing stops immediately when paused, killed or timed out.
- **No GPUs** (FAQ: CPU only; BYOC does not change this).

### Running several services and Docker
- Templates are built from Docker images plus build steps, with start and ready commands for processes.
- A documented template installs Docker and Docker Compose inside the sandbox (recommends at least 2 CPUs and 2 GB RAM), so a multi-service app can be started with Compose inside one microVM.
- Every listening port is reachable at a per-sandbox URL (`https://<port>-<sandbox>.<domain>`) with optional access tokens.
- Egress allow/deny lists, a secrets store whose values are injected by the egress proxy (never enter the sandbox), volumes that outlive sandboxes, and lifecycle webhooks are listed in the index.

### Open source: E2B Runtime and E2B Embed (github.com/e2b-dev/runtime)
- E2B Runtime is "the complete backend that powers E2B Cloud", written in Go, Apache-2.0. Same code serves the public cloud, dedicated deployments and Embed.
- Design: templates are pre-booted VMs (memory, disk, machine state) in object storage; creating a sandbox restores one; memory pages are served lazily via `userfaultfd`; the root filesystem is a copy-on-write overlay. Creates, resumes and forks take the same path. Control plane and data plane are separated (sandbox traffic goes from edge to node, not through the API).
- Isolation: one Firecracker microVM per sandbox, own cgroup and network namespace, per-sandbox nftables egress firewall with SNI/Host-based domain allow/deny lists.
- Pause ships a diff of memory and disk to object storage; resume prefers the node that still has it cached; idle sandboxes auto-pause and traffic wakes them.
- **E2B Embed** runs "the whole E2B stack, every feature included, on a single machine": Docker Compose on a Linux host you own, Terraform on GCP/AWS/Azure, or `kubectl apply -k` on one Kubernetes node. Same SDK and API; templates, logs and data stay on the machine; no E2B account or license key needed. Scaling across machines is a commercial conversation.
- **BYOC** (Enterprise): E2B provisions and operates the cluster inside the customer's AWS/GCP/Azure VPC with Terraform; templates, snapshots and logs stay in the VPC; anonymized cluster metrics go to E2B. The docs stress that BYOC is not self-hosting.

## Key quotes
1. "A paused sandbox is kept indefinitely. There is no time-to-live and no automatic deletion, and E2B never kills a paused sandbox on its own." (Sandbox persistence)
2. "Max continuous runtime is the time a sandbox can run without being paused, not a cap on how long a sandbox can exist." (Billing & limits)
3. "You only pay while a sandbox is actively running." (Billing & limits, FAQ)
4. "A sandbox is a resumed snapshot." (E2B Runtime README, "Why it's fast")
5. "Embed is a single-machine product; if you need to scale across machines, or want E2B to operate the deployment in your cloud account, that is BYOC." (BYOC)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| E2B is a Firecracker-based sandbox provider (ADR-0002, F-001 D5) | One Firecracker microVM per sandbox | ✅ confirmed |
| "Open-source infra" (brief) | Full backend Apache-2.0; single-node self-host via Embed; multi-node self-host is not packaged (BYOC is managed) | ⚠️ partly: open source, but only single-machine self-hosting is turnkey |
| Suspend/resume as an option for Phase 5 (STATUS row 6) | Pause/resume with memory, auto-pause, auto-resume on traffic, fork | ✅ confirmed |

## Relevance to our framework
- **(a) Factory deployment per client size.** Embed is a concrete pattern for Line B: one Linux host (Compose) or one Kubernetes node runs the full sandbox stack next to the factory. Beyond one node, the options are E2B Cloud, BYOC or our own scheduler.
- **(b) Agent sandboxes.** E2B matches the idle-heavy agent profile closely: microVM isolation, create ≈ resume ≈ fork on one code path, compute billed only while running, paused state kept indefinitely, wake on traffic. The 24-hour (Pro) / 1-hour (Hobby) cap is on *continuous* running, so long-lived agents must pause periodically. No GPU.
- **(c) Booting client apps.** Docker/Compose inside the VM plus per-port URLs lets an agent start a multi-service app and test it; give such sandboxes ≥2 vCPU / 2 GB+.
- **(d) Thin and vendor-neutral.** The same SDK/API across SaaS, BYOC and self-hosted Embed makes E2B a good reference backend for `Runner.sandbox: microvm`. We should still keep our own sandbox interface (create, exec, pause, resume, fork, expose port, kill) so E2B is one adapter, not a dependency. Licence Apache-2.0; pricing per second plus plan fee; mature SaaS, Embed newer.
