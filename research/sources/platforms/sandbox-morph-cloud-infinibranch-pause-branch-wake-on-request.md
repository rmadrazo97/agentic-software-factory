# Morph Cloud documentation: Pause/Resume, Branch, TTL, Wake-on-Request, Auto-Scale-to-Zero Agent Workspaces, Plans, FAQ, and the "Introducing Infinibranch" post

> **Source record**
> - **ID:** S-256
> - **Author / org:** Morph Labs (Morph Cloud)
> - **Type:** platform/repository: product documentation + vendor blog post (folder: `platforms/`)
> - **Date:** docs living, undated; "Introducing Infinibranch" 2024-11-19
> - **URL:** https://cloud.morph.so/docs/llms-full.txt (sections: Pause / Resume, Branch, TTL, Wake-on-Request Configuration, Auto-Scale-to-Zero Agent Workspaces, Plans, FAQ, Layered Snapshot Builds with Infinibranch); https://cloud.morph.so/docs/blog/authors/morph-team (Introducing Infinibranch)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the listed doc sections were read from the full-text dump; the blog post was read only via a summarising fetch (no timing figures beyond start-up). The docs do not state the virtualization technology. Not read: Devboxes pages, API reference
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (copyrighted)

## Summary
Morph Cloud offers VMs ("MorphVMs") that always start from **snapshots**. An instance can be **paused** (memory and processes preserved, storage billed only), **resumed** exactly where it stopped, and **branched**: snapshot the instance and launch N identical clones, which can be branched again. A **TTL** with `pause` or `stop` action plus **wake-on-request** (on HTTP to an exposed service, or on SSH/exec) gives "auto-scale-to-zero agent workspaces". Morph's November 2024 post introduced this as **Infinibranch**, claiming sub-250 ms start-up and OCI/Docker-in-Docker compatibility. Morph now leads with "Devboxes" (workspaces on top of these primitives) and also runs GitHub Actions jobs on its VMs.

## Detailed notes

### Pause / Resume
- Pause suspends the instance and preserves memory, processes and running applications; "effectively the same as if you had snapshotted the instance". Resume restores the exact state.
- Pause vs stop: pause keeps running state and charges storage only; stop releases everything (restart only from a snapshot).

### Branch
- Branch = snapshot the instance, then start a given number of clones from it; clones can be branched again (`instance.branch(3)`, `morphcloud instance branch <id> --count 3`).
- Listed uses: parallel testing, ML training variants, team environments, A/B deployment tests, batch processing. Morph points developers who just want "many workspaces" to Devboxes and positions branching for RL environments and test-time scaling.
- Disk capacity changes must complete before branching; each clone inherits the captured capacity.

### TTL, wake-on-request and scale to zero
- `ttl_seconds` with `ttl_action` = `stop` (delete, no further charges) or `pause` (keep memory, storage charged). TTL can be set at start or updated later.
- Wake-on-request: `wake_on_http` (requests to an exposed HTTP service) and `wake_on_ssh` (SSH sessions and SDK/CLI/REST `exec` calls). There is no separate wake-on-exec flag. Users "experience a brief delay" on wake.
- The "Auto-Scale-to-Zero Agent Workspaces" guide combines both: pause after inactivity, resume on the next HTTP request, exec or SSH, with "zero compute charges while idle" and memory preserved.

### Snapshots as build layers
- `Snapshot.build(...)` treats snapshots like Docker layers: each step (shell command or Python callable) is snapshotted and cached, so rebuilds resume from the last unchanged layer and rollbacks are cheap.

### Plans
- Usage is measured in Morph Compute Units: 1 MCU = 1 vCPU-hour + 4 GB RAM-hours + 16 GB disk-hours, or 5 TB snapshot-hours.
- Developer plan: $0/month with 300 free MCUs/compute hours, then pay-as-you-go; quota up to 64 vCPU, 256 GB RAM, 1,024 GB storage. Accounts need an invite (signing-up page).

### Infinibranch post (2024-11-19, via summary)
- Claims "instantaneous" snapshot, branching and restore and a start-up time under 250 ms; MorphVMs run any OCI container including Docker-in-Docker; storage is separated from compute. No isolation details or measured branch times were given in what was read.

### What is not documented in what was read
- Virtualization technology, GPU support, maximum instance lifetime and self-hosting. Morph's GitHub Actions product uses "self-hosted runner" labels, but that means Morph-managed runners, not customer-hosted Morph.

## Key quotes
1. "You'll only be charged for storage, not compute resources." (Pause / Resume, when to use pause)
2. "Branching creates a snapshot of an instance and then launches a specified number of new instances from that snapshot." (Branch)
3. "There is no separate `wake_on_exec` setting." (Wake-on-Request)
4. "Zero compute charges while idle" (Auto-Scale-to-Zero Agent Workspaces, overview)
5. "Fully OCI Compatible, run any docker container (and any docker-in-docker workload) on MorphVMs" (Introducing Infinibranch, via summarising fetch)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) Morph Cloud offers snapshots/branching | Pause/resume with memory, branch N clones, snapshot layers | ✅ confirmed |
| Sub-250 ms snapshot/branch/restore (vendor marketing seen in search results) | The post read gives <250 ms only for start-up; branch/restore are "instantaneous" without figures | ⚠️ unverified vendor claim |

## Relevance to our framework
- **(a) Factory deployment.** Not applicable (SaaS, invite-based, no self-host documented).
- **(b) Agent sandboxes.** Morph's TTL-pause + wake-on-exec is the cleanest expression of the "serverless VM" pattern we want: an idle agent costs storage only and wakes on the next tool call. Branching a *running* VM is the strongest primitive for best-of-N attempts and for forking an agent at a decision point.
- **(c) Booting client apps.** Docker-in-Docker on MorphVMs, exposed HTTP services, and layered snapshot builds (prebuilt "app booted and seeded" layer, then branch per test) fit app testing well.
- **(d) Vendor neutrality.** Small vendor, isolation tech undisclosed, no self-host: use only as an optional backend. The vocabulary (pause, branch, TTL action, wake-on) is worth standardising in our sandbox interface because E2B, Daytona VMs and Fly offer equivalents.
