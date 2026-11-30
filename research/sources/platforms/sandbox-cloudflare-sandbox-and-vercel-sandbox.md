# Platform-bundled sandboxes: Cloudflare Sandboxes on Containers (concepts, Sandbox lifetime, Containers architecture, pricing, limits) and Vercel Sandbox (overview, concepts, pricing)

> **Source record**
> - **ID:** S-258
> - **Author / org:** Cloudflare; Vercel
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents; Cloudflare "Choose a sandbox environment" modified 2026-11-24; Vercel Sandbox overview last updated 2026-09-22
> - **URL:** https://developers.cloudflare.com/sandbox/concepts/ ; https://developers.cloudflare.com/sandbox/concepts/lifetime/ ; https://developers.cloudflare.com/containers/concepts/architecture/ ; https://developers.cloudflare.com/containers/platform/pricing/ ; https://developers.cloudflare.com/containers/platform/limits/ ; https://vercel.com/docs/sandbox ; https://vercel.com/docs/sandbox/concepts ; https://vercel.com/docs/sandbox/pricing (all read as Markdown)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the Cloudflare concepts and lifetime pages and the Vercel overview were read in full; the Containers architecture, pricing, limits and the Vercel concepts and pricing pages were read in part (relevant sections). Not read: Vercel persistent-sandboxes, snapshots and security pages, Cloudflare snapshot how-to pages
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (copyrighted)

## Summary
Two application platforms now bundle agent sandboxes into their serverless stacks, with opposite idle models. **Cloudflare**: a Linux sandbox is a **Durable Object** (named, e.g. by session ID) that starts a **Container** instance, each in its own **microVM**. The instance runs while the Durable Object is active plus an inactivity timeout of up to 6 hours; **code running inside does not count as activity**, and an idle running instance is billed for memory and disk. There is no pause: state crosses instances only via filesystem **snapshots** (public beta, 30-day expiry) or R2 buckets. Cloudflare also offers **Dynamic Workers** (V8 isolates) for generated JavaScript that only calls methods the host Worker passes in. **Vercel Sandbox** runs each sandbox in a **Firecracker microVM**; sandboxes are **persistent by default** (filesystem auto-snapshotted on stop and restored on the next SDK call), sessions last at most 24 hours on Pro, and **Active CPU pricing** charges CPU only while code actually uses it, so waiting on model calls costs memory but little CPU. Vercel also ships an "eve software factory" template that uses Sandbox for repository work.

## Detailed notes

### Cloudflare: choosing an environment (sandbox/concepts)
- **Container**: a Linux image in a microVM "with its own kernel and network, which no other workload shares"; for code that needs Linux (npm test, preview servers, toolchains). The Worker controls start, Internet access and which HTTP requests reach it. Containers have cold starts.
- **Dynamic Worker**: V8 isolate plus a process sandbox; receives only the methods and values the Worker passes in; no bindings or credentials inherited; can be cut off from the Internet (`globalOutbound: null`). Used by Code Mode.
- Pattern given: answer questions through scoped methods in a Dynamic Worker, then start a Container to run the test suite when the agent proposes a patch.

### Cloudflare: sandbox lifetime (sandbox/concepts/lifetime)
- The Durable Object keeps its storage (session data, snapshot ID) until deleted; the container instance lives only until stopped; the next `start()` makes a new instance.
- An instance keeps running while its Durable Object handles a request, alarm, stream or accepted WebSocket, then for `setInactivityTimeout()` (up to 6 hours). Work inside the instance is not activity; an alarm that checks the work more often than the timeout keeps it alive.
- Billing: memory and disk are billed for the whole time an instance runs, busy or idle; nothing after it stops. Keeping a dev server alive through an hour's wait means paying for that hour.
- Stops: timeout (SIGTERM then stop), `destroy()`, main process exit, or a platform event ("Cloudflare does not guarantee that an instance runs for a set time"). Deploys restart Durable Objects but keep instances running; the timeout must be set again after a restart.
- Snapshots (public beta): `snapshotContainer()` saves the writable root filesystem (not memory, processes or mounts); starting from it creates a new instance that re-runs its entrypoint; expires 30 days after creation or last restore. R2 buckets can be mounted for files that must outlive the workspace.

### Cloudflare: Containers platform
- Cold starts "can often be in the 1-3 second range" depending on image size and entrypoint work.
- Pricing (Workers Paid, $5/month): billed per 10 ms while running; memory $0.0000025 per GiB-second, CPU $0.000020 per vCPU-second on **active usage only**, disk $0.00000007 per GB-second; memory and disk on provisioned size. Included: 25 GiB-hours memory, 375 vCPU-minutes, 200 GB-hours disk per month.
- Instance types from `lite` (1/16 vCPU, 256 MiB) to `standard-4` (4 vCPU, 12 GiB, 20 GB); per-instance max 4 vCPU / 12 GiB / 20 GB; account-level concurrency limits (e.g. 15,000 vCPU).

### Vercel Sandbox (overview, concepts, pricing)
- Each sandbox is a Firecracker microVM with a dedicated kernel; Vercel contrasts this with Docker containers that share the host kernel. Privileged workloads such as Docker, VPN clients and FUSE are supported.
- Images: Vercel managed images (default includes Node.js LTS, Python 3.14 and coding agents) or custom OCI images from Vercel Container Registry; snapshots for prepared environments.
- **Persistent by default**: on stop (timeout or `stop()`), the filesystem is snapshotted and configuration preserved; the next SDK call on that named sandbox starts a new **session** from the latest snapshot. The pages read describe filesystem snapshots only, so running processes start again in the new session. Default timeout 5 minutes; the maximum applies per session (Hobby 45 minutes, Pro/Enterprise 24 hours). **Drives** are mountable storage that outlives sandboxes.
- Pricing (iad1): Active CPU $0.128/hour (I/O waits not counted), provisioned memory $0.0212/GB-hour (2 GB per vCPU, 1-minute minimum), $0.60 per million creations, snapshot storage $0.08/GB-month, drive storage $0.05/GB-month; data transfer billed for egress and exposed-port traffic. Vercel's own example: a 1 vCPU / 2 GB sandbox idle all day costs about $1.05, busy all day about $4.09, stopped $0.
- Limits: 10 concurrent sandboxes on Hobby, 10,000 on Pro/Enterprise; vCPUs 1 or even numbers up to 32 depending on plan.
- Other features: network egress controls with credentials injected by Vercel, multi-agent isolation (one Linux user per agent), SDKs for JS/TS and Python, a CLI, agent skills. A template ("Foreman", an eve software factory) routes requests through intake, investigation, implementation and review stages using Sandbox for repository work (not read further).

## Key quotes
1. "Code that runs inside the instance does not count as activity." (Cloudflare, Sandbox lifetime)
2. "While an instance runs, Containers bill its memory and disk, whether or not anything inside it does work." (Cloudflare, Sandbox lifetime)
3. "Container cold starts can often be in the 1-3 second range, but this is dependent on image size and code execution time, among other factors." (Cloudflare, Containers architecture)
4. "Sandboxes are persistent by default: when a sandbox stops, Vercel automatically snapshots its filesystem, and the sandbox configuration is preserved across sessions, so both are restored the next time you resume." (Vercel, Concepts)
5. "With Active CPU pricing, Vercel doesn't charge you for CPU while your code waits for those responses." (Vercel, Sandbox overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Ramp's API layer uses Cloudflare Durable Objects (S-021) | Cloudflare's own sandbox model is a Durable Object per sandbox that starts a Container | ✅ consistent pattern |
| `Runner.sandbox.type: container \| microvm` (factory-as-code README) | Both vendors run "containers" inside microVMs; the image is a container, the boundary is a VM | ⚠️ the two types overlap: image format and isolation boundary are separate choices |

## Relevance to our framework
- **(a) Factory deployment.** Cloudflare's "Durable Object per session that owns a sandbox" is a neat control-plane pattern: a named, durable coordinator holding session state and the snapshot ID, separate from the disposable compute. Our factory service can play the same role per work item.
- **(b) Agent sandboxes.** Two cost models to compare: *pay for allocated memory while idle* (Cloudflare, Vercel memory) vs *pause to zero* (E2B, Fly, Morph). Vercel's Active CPU shows the middle way; neither platform keeps memory across a stop, so a waiting agent either pays to stay up or restarts its processes from a file snapshot.
- **(c) Booting client apps.** Both support Docker/privileged workloads or Linux images and preview URLs; Cloudflare's hint that in-sandbox work is not "activity" means test runs need explicit keep-alive.
- **(d) Vendor neutrality.** Both are tied to their platforms (Workers, Vercel projects/OIDC) and not self-hostable; useful only if a client already lives there. The split between a capability-scoped isolate (Dynamic Worker) for "tool calls" and a full Linux sandbox for "run the tests" is a portable design idea.
