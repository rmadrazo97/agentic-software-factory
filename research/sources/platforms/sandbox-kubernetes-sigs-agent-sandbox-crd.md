# kubernetes-sigs/agent-sandbox: Sandbox CRD and controller (SIG Apps), extensions (SandboxTemplate, SandboxClaim, SandboxWarmPool), roadmap, performance-tuning guide and examples (Kata/Firecracker, gVisor GPU pod snapshots, Docker Sandboxes in a pod)

> **Source record**
> - **ID:** S-260
> - **Author / org:** Kubernetes SIG Apps, `kubernetes-sigs/agent-sandbox` contributors
> - **Type:** platform/repository: open-source repository (folder: `platforms/`)
> - **Date:** repository at commit `bc731ac` (2026-11-28); latest release tag seen v1.0.9 (v1.0.0 and v0.1.0 also tagged)
> - **URL:** https://github.com/kubernetes-sigs/agent-sandbox (read from a shallow clone: `README.md`, `roadmap.md`, `api/v1beta1/sandbox_types.go`, `docs/performance-tuning.md`, `examples/firecracker-sandbox/README.md`, `examples/gpu-l4-snapshot-sandbox/README.md`, `examples/docker-sbx/README.md`, examples list); site https://agent-sandbox.sigs.k8s.io
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the README, roadmap and listed files were read; the API types file and the performance guide were read in part; the examples only by their README openings. Not read: KEPs, the website docs, SDK references
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (Apache-2.0)

## Summary
Agent Sandbox is a Kubernetes **SIG Apps** project that adds a `Sandbox` custom resource for **isolated, stateful, singleton workloads** such as agent runtimes: one pod with a stable hostname and network identity, optional persistent volumes, and lifecycle control (scheduled deletion, **suspend/resume** by setting `operatingMode: Suspended`, which deletes the pod but keeps the object and its volumes). Extensions add `SandboxTemplate`, `SandboxWarmPool` (pre-warmed sandboxes) and `SandboxClaim` (take one from a pool). It is explicitly a **sandbox orchestrator**: isolation is delegated to a RuntimeClass such as **gVisor** or **Kata Containers** (including Kata with Firecracker, about 125 ms boot in the example). It ships Go and Python SDKs and an optional HTTP router. Auto suspend/resume on inactivity and scale-to-zero are on the 2026 roadmap as **planned**, not done. This is the Kubernetes-native answer to "Kubernetes was built for stateless replicas; agents are stateful singletons".

## Detailed notes

### Core API (README, sandbox_types.go)
- `Sandbox` = one stateful pod with stable identity and persistent storage; fills the gap between Deployments (stateless replicas) and StatefulSets (numbered replicas).
- `spec.operatingMode`: `Running` (controller keeps a pod, and a Service if requested) or `Suspended` (controller terminates the pod while retaining the Sandbox object and its volumes). Readiness is reported separately via a `Ready` condition; a `Suspended` condition reports suspension progress.
- `shutdownTime` (absolute expiry) with `shutdownPolicy` `Delete` or `Retain`; pod and Service are always deleted on expiry.
- Installation: Kubernetes 1.25+ with CEL validation (1.29+ recommended); one manifest for core + extensions; release manifests pinnable by version. Gateway-based client connections need Gateway API CRDs (Kubernetes 1.31+ for the full bundle).
- SDKs: Go (`sigs.k8s.io/agent-sandbox/clients/go/sandbox`) and Python (`k8s-agent-sandbox`). The **Sandbox Router** is an HTTP reverse proxy from SDKs to sandbox pods, needed with Kata/gVisor where pod port-forwarding is unavailable.

### Extensions
- `SandboxTemplate` (reusable definition), `SandboxWarmPool` (keeps N ready sandboxes from a template), `SandboxClaim` (adopts a sandbox from a pool; exposes claim identity metadata on the pod).

### Performance (docs/performance-tuning.md)
- Most latency figures concern **warm adoption** (binding a pre-created sandbox). Claims that set `spec.env` or `spec.volumeClaimTemplates` always cold-start, so pool sizing does not help them.
- Burst warm adoption: about 300 claims/s per cluster at p90 ≤ 200 ms (example: 3,600 claims in 12 s from a 3,700-sandbox pool). Sustained adoption with refill: about 70–85 sandboxes/s per warm pool, limited by the controller workqueue and kube-scheduler QPS; shard across pools beyond that.

### Roadmap 2026 (roadmap.md)
- In progress: decouple API from runtime (portable backend via a common proto), rolling updates for templates/pools, smart warm-pool selection, richer Python SDK (files, `run_code`), TypeScript SDK, support for OpenClaw price-performance targets (smaller images, microVM cold starts).
- Planned: **auto suspend/resume** on inactivity and wake on traffic or API call, **scale to zero**, claim latency 200 → 100 → 50 ms, time-to-first-instruction benchmarks, multi-sandbox per pod, MCP server endpoint, identity and network policy attached at claim time, storage customisation at claim time.

### Examples (selection)
- `firecracker-sandbox`: Kata Containers with the Firecracker VMM (`kata-fc`), "roughly 125 ms" boot and small memory footprint, versus QEMU-based `kata-qemu`.
- `gpu-l4-snapshot-sandbox`: on GKE Sandbox (gVisor) with an L4 GPU, a GKE Pod Snapshot is taken, the Sandbox is suspended (GPU freed) and resumed from the snapshot with process memory **and GPU memory** restored (NVIDIA `cuda-checkpoint` + gVisor checkpoint). This is a GKE feature, not a generic one.
- `docker-sbx`: Docker Sandboxes (`sbx`) daemon in a privileged Sandbox pod on a KVM node; each agent gets its own microVM inside; the Sandbox supplies identity, storage and scheduling.
- Other example names include `kata-aks`, `kata-gke-sandbox`, `openclaw-gvisor-sandbox`, `keda-scale-to-zero`, `kueue-agent-sandbox`, `podsnapshot-golden-warmpool`, `playwright-sandbox`, `ci-runner-sandbox`, `claude-code-sandbox`, `opencode-sandbox`, `harbor-terminal-bench`, `windows-sandbox`.

## Key quotes
1. "agent-sandbox enables easy management of isolated, stateful, singleton workloads, ideal for use cases like AI agent runtimes and reinforcement learning." (README)
2. "Agent Sandbox is a *sandbox orchestrator*. It delegates low-level container isolation to secure "Sandbox Runtimes" (like gVisor or Kata Containers)" (README, scope note)
3. "the controller terminates the backing Pod while retaining the Sandbox object and its volumes." (sandbox_types.go, `SandboxOperatingModeSuspended`)
4. "Automatically suspend inactive sandboxes and resume them upon traffic or API invocation." (roadmap.md, Auto Suspend/Resume, planned)
5. "The result is a microVM-isolated sandbox that boots in roughly **125 ms**" (examples/firecracker-sandbox)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Kubernetes is built for stateless replicas; agents differ (brief, Q8) | The project exists precisely because Deployments/StatefulSets don't fit singleton stateful sandboxes | ✅ confirmed |
| Kata Containers / gVisor as the isolation layer (brief) | agent-sandbox delegates isolation to RuntimeClasses: gVisor, Kata (QEMU or Firecracker) | ✅ confirmed |
| Kagent (S-197) covers agents on Kubernetes | Kagent defines agents; agent-sandbox runs isolated stateful sandboxes; the two are complementary | ✅ different layer |

## Relevance to our framework
- **(a) Factory deployment.** For SMB/enterprise clients that already run Kubernetes, this is the standard, vendor-neutral way to host agent sandboxes: install one manifest, choose a RuntimeClass (gVisor for density, Kata/Firecracker for VM isolation), use warm pools for fast start. It needs a cluster, so it is the top tier, not the laptop/VPS tier.
- **(b) Agent sandboxes.** Gives stable identity, PVC-backed state, warm pools and declarative suspend (pod deleted, volumes kept = cold resume). It does **not** yet give memory-preserving pause or automatic idle suspend (planned); memory snapshots exist only via platform features such as GKE Pod Snapshots.
- **(c) Booting client apps.** A pod can carry sidecars, or run `sbx`/Docker-in-microVM for full Compose; NetworkPolicy and the router handle egress and access.
- **(d) Thin and vendor-neutral.** Apache-2.0, SIG-governed, v1.x releases. Map `Runner.sandbox` onto `SandboxTemplate` + `SandboxClaim` for the cluster tier and onto E2B Embed / Docker Sandboxes / a hosted API for smaller tiers, behind one interface.
