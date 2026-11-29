# Daytona: Sandboxes (container, Linux VM, Windows, macOS and GPU classes; lifecycle; automated stop/pause/archive/delete), Billing, Regions (bring your own compute), and the archived open-source repository

> **Source record**
> - **ID:** S-255
> - **Author / org:** Daytona
> - **Type:** platform/repository: product documentation + repository README (folder: `platforms/`)
> - **Date:** living documents, undated; the repository notice is dated June 2026
> - **URL:** https://www.daytona.io/docs/en/sandboxes.md ; https://www.daytona.io/docs/en/billing.md ; https://www.daytona.io/docs/en/regions.md ; https://www.daytona.io/docs/llms.txt ; https://github.com/daytonaio/daytona (README; LICENSE at tag v0.190.0)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the sandboxes page (lifecycle, classes, automated lifecycle, linked sandboxes) and the billing page were read as Markdown; the regions page and README were read in part. Not read: the bring-your-own-compute page, limits page, snapshots page and the architecture page
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (docs are copyrighted; the archived repository is AGPL-3.0)

## Summary
Daytona sells "full composable computers" for agents through SDKs (Python, TypeScript, Go, Ruby, Java), a REST API and a CLI. The default **container** sandbox starts fast (marketed as under 90 ms) but cannot pause or fork: when idle it is **stopped** (filesystem kept, memory lost, only disk billed) and later **archived** to object storage (not billed). **Linux VM and Windows** sandboxes add **pause/resume with memory**, **fork** (with a fork tree) and memory snapshots. GPU sandboxes (NVIDIA and AMD, up to 8 GPUs, on-demand or spot) are ephemeral. **Linked sandboxes** put ephemeral children on the parent's runner and a shared network, which fits "agent plus the app it is testing". Custom regions run on the customer's own machines. The open-source repository (AGPL-3.0) was **archived in June 2026**; core development moved to a private codebase.

## Detailed notes

### Sandbox classes (sandboxes.md)
- Container (default): Linux containers, dynamic builds from Docker images or a declarative builder. Default 1 vCPU / 1 GB RAM / 3 GiB disk; organisation maximum 4 vCPU / 8 GB / 10 GB by default.
- Linux VM and Windows VM: created from VM snapshots only (no dynamic builds); default VM sizes `daytona-vm-small/medium/large` (1–4 vCPU, 1–8 GiB). Nested virtualization (KVM inside the guest) on Linux VMs if enabled for the organisation.
- macOS on dedicated Apple silicon.
- GPU: NVIDIA (H100, H200, B200, B300, RTX Pro 6000, RTX 4090/5090, L40S) and AMD MI355X; up to 8 GPUs; each GPU adds up to 16 vCPU, 192 GB RAM, 512 GB disk; ephemeral; spot GPUs can be preempted without warning.

### Lifecycle feature matrix
| Feature | Container | Linux VM | Windows | GPU |
|---|---|---|---|---|
| Pause / resume (memory kept) | ✗ | ✓ | ✓ | ✗ |
| Stop (filesystem kept, memory lost) | ✓ | ✓ | ✓ | ✓ |
| Archive (filesystem to object storage) | ✓ | ✗ | ✗ | ✗ |
| Fork | ✗ | ✓ | ✓ | ✗ |
| Snapshot, filesystem only | ✓ | ✓ | ✓ | ✓ |
| Snapshot, filesystem + memory | ✗ | ✓ | ✓ | ✗ |
- **Fork** duplicates a VM sandbox's filesystem and memory into an independent sandbox; Daytona tracks a fork tree, forks can be forked, and a parent cannot be deleted while it has active fork children. Containers instead snapshot the filesystem and create a new sandbox from it.
- **Recover** brings a sandbox in an error state back when it is marked recoverable.

### Automated lifecycle management
- **Auto-stop** (default 15 minutes; `0` = run indefinitely). It triggers even if processes run inside; only external interaction resets the timer: lifecycle state changes, requests through preview URLs, active SSH connections (and SDK interactions per the auto-pause section).
- **Auto-pause** (VM only; mutually exclusive with auto-stop; default 60 minutes for VM classes when neither is set). Preview traffic does not reset this timer.
- **Auto-archive** (containers only) after a stopped period; **auto-delete** after a stopped period (`0` = delete on stop = ephemeral).
- **Wall-clock TTL** destroys a sandbox at a fixed deadline regardless of state; an API call updates "last activity" to reset the inactivity timer.

### Linked sandboxes
- Ephemeral children attached to a parent sandbox are scheduled on the **same runner** and joined into a **shared link network** with DNS aliases by name/ID. Children cannot be persisted, auto-delete on stop, and are deleted with the parent (1:N).

### Billing (billing.md)
| State | vCPU | RAM | Disk |
|---|---|---|---|
| Creating / starting / stopping / pausing / started | ✓ | ✓ | ✓ |
| Stopped | ✗ | ✗ | ✓ |
| Paused (VM) | ✗ | ✗ | ✓ (memory state not billed) |
| Archived (container) | ✗ | ✗ | ✗ |
| Deleted | ✗ | ✗ | ✗ (snapshots still billed) |
- Billing is for **reserved** resources, not used ones. Free credits are not usable for GPU sandboxes. Prices per unit were not read.

### Regions and self-hosting
- **Custom regions** run on compute the organisation provides and manages, attached through "bring your own compute (BYOC)"; no concurrency limits beyond the attached capacity. The control plane remains Daytona's (the BYOC page itself was not read).
- The README of `daytonaio/daytona` now says the repository is no longer maintained: as of June 2026 core development moved to a private codebase; the code stays available under its licence (AGPL-3.0 at v0.190.0) without support.
- Platform features listed in the README: organisations, audit logs, OpenTelemetry, webhooks, network limits, LSP, computer use, MCP server, Git operations, PTY, VNC, SSH, preview URLs, custom preview proxy.

## Key quotes
1. "Pause is not supported for container sandboxes." (Sandboxes, Pause / resume)
2. "The auto-stop triggers even if there are internal processes running in the sandbox." (Sandboxes, Auto-stop)
3. "Archive moves a stopped sandbox's filesystem to object storage and frees disk quota." (Sandboxes, Archive)
4. "Custom regions run on compute that your organization provides and manages." (Regions)
5. "As of June 2026, Daytona's core development has moved to a private codebase." (GitHub README notice)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) Daytona is an open-source option | AGPL-3.0 code exists but the repository is archived and unmaintained since June 2026 | ⚠️ differs: no longer a maintained open-source option |

## Relevance to our framework
- **(a) Factory deployment.** Custom regions (own machines, Daytona control plane) suit SMB/enterprise clients that need data locality; not a fully self-hosted path any more.
- **(b) Agent sandboxes.** Daytona makes the cost tiers explicit and is a good template for our own lifecycle policy: running (all billed) → stopped/paused (disk only) → archived (free, slower restore) → deleted, each driven by inactivity timers. Note the trap: inactivity is *external* interaction, so a long agent run inside the sandbox needs keep-alive calls. Memory pause and fork exist only on VM sandboxes.
- **(c) Booting client apps.** Linked sandboxes (same runner, shared private network, cascade delete) are a ready pattern for "agent sandbox + one sandbox per app service", as an alternative to Compose inside one VM.
- **(d) Vendor neutrality.** Treat Daytona as SaaS with a BYOC option, not as open source. The AGPL fork is a risk, not a foundation.
