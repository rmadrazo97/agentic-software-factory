# Modal Sandboxes: guide (runtimes, lifetime, idle timeout, readiness probes, Docker in a Sandbox), Sandbox snapshots, and Sandbox pricing

> **Source record**
> - **ID:** S-254
> - **Author / org:** Modal Labs
> - **Type:** platform/repository: product documentation and pricing page (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved (the snapshots page notes a breaking change in client v1.5 / v0.8.0)
> - **URL:** https://modal.com/docs/guide/sandboxes ; https://modal.com/docs/guide/sandbox-snapshots ; https://modal.com/pricing ; https://modal.com/docs/guide/security
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the four pages were read (HTML converted to text, plus summarising fetches for the guide and snapshots pages). Not read: the networking/tunnels page, the "Scaling to 1 million concurrent sandboxes" blog post and the API reference
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (copyrighted)

## Summary
Modal Sandboxes are containers for untrusted code, created from Python, JavaScript or Go SDKs on Modal's serverless platform. They run on one of two runtimes: **gVisor** (default for most workloads, and the only one that supports GPUs) or a **VM runtime** with its own Linux kernel (needed for Docker inside the sandbox, FUSE or nested cgroups). A sandbox lives 5 minutes by default and at most 24 hours; an `idle_timeout` can terminate it when inactive. There is **no in-place pause/resume**: state is carried across sandboxes with **filesystem snapshots** (diffs, 30-day default TTL), **directory snapshots**, or alpha **memory snapshots** (7-day expiry, terminate the sandbox, no GPU). Sandboxes are billed per second at non-preemptible rates (3x list price), and Modal is SaaS only. Ramp's Inspect agent runs on Modal Sandboxes (S-021).

## Detailed notes

### Creating and configuring Sandboxes (guide)
- `modal.Sandbox.create(...)` with an Image, Volumes, Secrets, CPU, memory and GPU; `sb.exec(...)` runs commands; an optional entrypoint process. Nearly all Function configuration options apply.
- Prefer **named, prebuilt Images** so a sandbox launch never triggers an image build.
- Lifecycle events: requested, scheduled to a worker, started, ready (readiness probe succeeded), finished (entrypoint exited, terminated, timeout, OOM).
- **Named Sandboxes:** unique among running sandboxes in a deployed App; `from_name()` returns only a running sandbox. `detach()` frees client resources without stopping the remote sandbox.

### Runtimes and isolation
- gVisor (Google's container runtime) "provides strong isolation and is suitable for most workloads".
- VM runtime: own Linux kernel; required for Docker in the Sandbox, FUSE, nested cgroups. Unset `runtime` lets Modal choose.
- GPU Sandboxes only on gVisor.
- Docker in a Sandbox: start `dockerd` as the entrypoint on the VM runtime with an exec readiness probe on `docker info`; containers on the Docker bridge can reach each other, and `/var/lib/docker` is included in filesystem snapshots. This is how several services can run inside one sandbox.

### Lifetime, idle and readiness
- Default lifetime 5 minutes; configurable up to **24 hours**. For longer, snapshot the filesystem and restore into a new sandbox.
- `idle_timeout`: a sandbox is active while a command runs, stdin is written, or a Tunnel has an open TCP connection; otherwise it is terminated after the idle period (terminated, not paused).
- Readiness probes: TCP (port accepts connections) or exec (command exits 0), default 100 ms interval, up to 5 minutes; `wait_until_ready()` blocks. Modal uses probe results to report startup durations.

### Snapshots (sandbox-snapshots)
- Uses listed: custom environments, backups for debugging, many runs from one initial state, branching to test changes independently.
- **Filesystem snapshots**: root filesystem as a diff from the base image, returned as an Image; restore uses the same fast-start path; many sandboxes can start from one snapshot (a filesystem-level fork). Mounted Volumes are excluded. Default TTL 30 days since v1.5 (previously indefinite); can be set or disabled.
- **Directory snapshots**: one directory, mountable into a running sandbox with `mount_image`; 30-day default TTL.
- **Memory snapshots (alpha)**: memory + filesystem, restores running processes; expire after 7 days; snapshotting currently terminates the sandbox; no GPUs; restore must run on the same instance type; open TCP connections close; no snapshot while an exec runs.

### Pricing and plans (pricing page)
- Sandboxes: CPU $0.00003942 per physical core per second (a physical core = 2 vCPU; minimum 0.125 cores), memory $0.00000667 per GiB-second (minimum 128 MiB); GPUs at standard GPU rates. The FAQ explains sandboxes are not preemptible, so a 3x multiplier on CPU and memory list price applies.
- Billing is on the higher of requested and used resources.
- Plans: Starter $0 + compute ($30/month credits, 250 containers, 10 GPU concurrency); Team $250 + compute ($100 credits, 10,000 containers, 50 GPUs); Enterprise custom.

### Security (security page)
- Worker runtime and storage written in Rust; each container runs in its own sandbox; SOC 2 Type II, HIPAA (with listed exclusions), GDPR DPA; Sandbox network access controls and audit logs. Shared-responsibility table: Modal provides isolation primitives; the customer must use them with egress restrictions, limits, timeouts and keep secrets out of untrusted workloads.

## Key quotes
1. "Sandboxes have a default maximum lifetime of 5 minutes." (Sandboxes guide)
2. "If you need a Sandbox to run for more than 24 hours, we recommend using Filesystem Snapshots to preserve its state, and then restore from that snapshot with a subsequent Sandbox." (Sandboxes guide)
3. "Use the VM runtime for workloads that expect a full Linux environment, such as running Docker inside the Sandbox, mounting FUSE filesystems, or managing resources with nested cgroups." (Sandboxes guide)
4. "Snapshotting a Sandbox will currently cause it to terminate." (Sandbox snapshots, memory snapshots)
5. "Sandboxes are billed at non-preemptible rates of 3x list price." (Pricing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Modal is a gVisor sandbox provider (ADR-0002, F-001 D5) | gVisor is one of two runtimes; a VM runtime with its own kernel also exists (needed for Docker-in-sandbox) | ⚠️ differs: gVisor *or* VM |
| Ramp: snapshots, warm sessions, sessions resume from a snapshot (S-021) | Filesystem snapshots restore into a new sandbox; memory snapshots are alpha | ✅ consistent (resume = new sandbox from snapshot) |

## Relevance to our framework
- **(a) Factory deployment.** Not applicable: Modal is SaaS only; useful as a Line A backend, not for Line B installs.
- **(b) Agent sandboxes.** Strong for burst scale and GPUs, weak for idle-heavy agents: no pause, idle sandboxes are terminated, and max 24 h, so "waiting for a human" means snapshot → terminate → restore (files only unless the alpha memory snapshot is used). Non-preemptible 3x pricing makes long-idle running sandboxes expensive.
- **(c) Booting client apps.** Use the VM runtime with `dockerd` + Compose; readiness probes give a built-in "app is up" signal we can reuse for the app-under-test.
- **(d) Vendor neutrality.** Proprietary platform with its own Image/Volume model; adopt only behind our sandbox interface. The readiness-probe and snapshot-TTL concepts are worth copying into `Runner.sandbox` semantics.
