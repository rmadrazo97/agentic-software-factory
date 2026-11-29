# AIM-Sandbox: AI agent sandbox benchmark of 11 providers

> **Source record**
> - **ID:** S-261
> - **Author / org:** Berk Kalelioğlu, AIMultiple
> - **Type:** article (independent benchmark report) (folder: `articles/`)
> - **Date:** updated 2026-11-27 (no separate first-publication date shown)
> - **URL:** https://aimultiple.com/ai-agent-sandbox
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 read via a summarising fetch that returned the method, the result tables and quotes; the downloadable CSV data was not retrieved
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (copyrighted)

## Summary
AIMultiple ran one harness against 11 hosted sandbox providers (Archil, Buddy, Cloudflare, Daytona, E2B, Fly.io Sprites, Modal, Northflank, Novita, Sail, Vercel): 1,506 runs covering start time (single and burst of 10), a real build-and-test job, pause/resume after 1 minute and 1 hour (including with 2 GiB of memory in use), and snapshot/restore. Most providers start a sandbox in under a second at the median (E2B 0.45 s, Cloudflare 0.48 s, Fly Sprites 0.47 s, Modal 0.60 s, Daytona 0.61 s), Vercel has a long tail, and Northflank is the outlier at about 7 s. Only some providers keep memory across a pause; among them E2B resumed fastest (about 0.2 s after an hour). Build-job time and list price vary more than start time does. This is the most neutral comparison found; it is not vendor-run, but it is a single-location test without a published harness.

## Detailed notes

### Method
- Sandbox size 2 vCPU / 4 GiB where offered (Fly Sprites fixed at 8 vCPU; Sail's smallest has 16 GiB). One client server in the US; providers in default regions (Daytona US).
- Up to 20 runs per provider per test; 120 s time limit for a start or resume; 24 of 1,506 runs excluded as caused by the authors' set-up or third parties (still listed).
- **Start**: create request → output of a one-line `echo`; **burst**: 10 creates at once.
- **Build job**: download pinned Node.js and the `marked` parser source, `npm ci`, build, run tests three times; timed inside the sandbox.
- **Pause/resume**: a random value, a counter and a file must survive; waits of 1 minute and 1 hour, plus a 1-hour run holding 2 GiB in memory. **Snapshot/restore**: same checks via snapshot, delete and restore into a new sandbox.
- Warm pools are not discussed; the harness is not published (summary CSVs are downloadable). Cloudflare was reached through a Worker the authors wrote; Daytona tested on v2 only.

### Results: start time (median / p90 / burst median, seconds)
| Provider | Median | p90 | Burst |
|---|---|---|---|
| Novita | 0.38 | 0.49 | 0.47 |
| E2B | 0.45 | 0.53 | 0.41 |
| Fly.io Sprites | 0.47 | 0.60 | 0.91 |
| Cloudflare | 0.48 | 0.60 | 0.49 |
| Vercel | 0.59 | 3.52 | only 5 of 20 started |
| Modal | 0.60 | 0.93 | 1.06 |
| Daytona | 0.61 | 0.77 | 0.72 |
| Archil | 0.78 | 0.82 | 0.91 |
| Buddy | 0.81 | 0.85 | 0.88 |
| Sail | 0.90 | 1.03 | 0.94 |
| Northflank | 7.06 | n/a | 6.80 |

### Results: build job (median seconds; list $/hour at 2 vCPU / 4 GiB)
Archil 48.6 ($0.190) · Daytona 50.5 ($0.191) · Novita 55.6 ($0.117) · Buddy 72.6 ($0.086) · Northflank 72.8 ($0.067) · Vercel 78.7 ($0.341, full CPU) · Fly Sprites 88.6 ($0.164) · E2B 95.7 ($0.166) · Sail 108.4 ($0.062) · Cloudflare 110.2 ($0.18; 15 of 20 completed) · Modal 130.1 ($0.238). About 80% of build time is the test suite.

### Results: pause/resume and snapshot/restore
- Resume after 1 hour with memory kept (median): E2B 0.21 s (0.23 s with 2 GiB in use), Novita 0.43 s, Sail 0.57 s, Archil 0.88 s, Fly Sprites 1.72 s. Files only: Buddy 5.09 s, Northflank 7.39 s, Vercel (3 runs).
- Modal, Daytona and Cloudflare were tested only via snapshots (no pause call used).
- Snapshot restore after 1 hour (median): Sail 0.52 s, E2B 0.55 s (1.13 s with 2 GiB, but reading back the 2 GiB took 99.3 s), Vercel 0.80 s, Cloudflare 0.86 s (files kept in 19 of 20), Modal 1.04 s, Novita 1.05 s, Archil 1.07 s, Daytona 2.38 s, Buddy 5.61 s.

### Other dimensions in the provider table
- Isolation: most use Firecracker microVMs; Fly Sprites a hardware-isolated VM; Sail a Linux VM; Modal gVisor or KVM; Novita and Buddy unstated.
- Persistence ranges from full memory and processes (E2B, Archil, Sprites, Sail, Novita) to files only (Vercel, Buddy, Northflank).
- Billing ranges from allocated resources per second to CPU and memory actually used, or per minute (Buddy). GPUs and self-hosting were not compared.

### Caveats stated
- Single US client location; one burst size; quotas limited some providers (Vercel, Fly Sprites build runs); list prices exclude plan fees. The page says it mentions none of AIMultiple's benchmarking-service subscribers; it carries calls to action for AIMultiple's own services.

## Key quotes
1. "Every provider gets the same build job and the same pause program, and the same sandbox size where it offers one." (Method)
2. "Sail ($0.062) and Northflank ($0.067) are the two cheapest." (Price)
3. "Vercel has the highest full-CPU price, $0.341 per hour, and finishes the build job in 78.7 s." (Price)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vendor marketing of sub-100 ms sandbox starts (Daytona "<90ms", S-255; Morph "<250 ms", S-256) | Measured create-to-echo medians are 0.38–0.9 s for all but one provider; Daytona 0.61 s; Morph not tested | ⚠️ marketing figures measure a narrower boundary |
| Suspend/resume is widely available (STATUS row 6) | Memory-preserving pause verified for E2B, Novita, Sail, Archil, Sprites; others keep files only or need snapshots | ⚠️ partial: not universal |

## Relevance to our framework
- **(a) Factory deployment.** Not directly; shows that hosted start latency is no longer a differentiator (sub-second for most), so choose on lifecycle, isolation, data location and price.
- **(b) Agent sandboxes.** The decisive differences for idle-heavy agents are (1) whether memory survives a pause and (2) resume time after long idle; E2B and Fly Sprites have measured memory-preserving resume. Restoring large memory is cheap to *resume* but slow to *read back*, so keep agent working sets small.
- **(c) Booting client apps.** The build job (npm ci + tests) varied 48–130 s, mostly CPU-bound test time: per-vCPU performance matters more than start time for app testing. Prefer prebuilt snapshots with dependencies installed.
- **(d) Vendor neutrality.** Use this harness design (create→echo, burst, build job, pause 1 min/1 h with memory canary, snapshot restore) as our own provider-qualification test, run per client region, so any backend we adopt behind `Runner.sandbox` is measured the same way.
