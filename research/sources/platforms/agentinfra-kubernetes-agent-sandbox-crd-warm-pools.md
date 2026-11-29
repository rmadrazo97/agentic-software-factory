# kubernetes-sigs/agent-sandbox: Sandbox CRD, SandboxTemplate, SandboxClaim, SandboxWarmPool (+ suspend/resume KEP-0694, roadmap, performance guide, KEDA and pod-snapshot examples)

> **Source record**
> - **ID:** S-262
> - **Author / org:** Kubernetes SIG Apps (kubernetes-sigs/agent-sandbox maintainers; launch post written by Google GKE staff)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** repository at commit `bc731ac` (2026-11-28); latest tag v1.0.12; launch post on the Google Open Source Blog 2025-11-11; "Agent Sandbox on GKE" GA post 2026-05-20
> - **URL:** https://github.com/kubernetes-sigs/agent-sandbox (+ https://agent-sandbox.sigs.k8s.io/docs/, https://opensource.googleblog.com/2025/11/unleashing-autonomous-ai-agents-why-kubernetes-needs-a-new-standard-for-agent-execution.html, https://cloud.google.com/blog/products/containers-kubernetes/bringing-you-agent-sandbox-on-gke-and-agent-substrate)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README, roadmap.md, docs/performance-tuning.md, docs/keps/694 suspend/resume, site snapshot docs, examples `keda-scale-to-zero`, `podsnapshot-golden-warmpool`, `claude-code-sandbox` read from a shallow clone; the two Google blog posts read via fetch summaries)
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (repository is Apache-2.0; docs quoted briefly)

## Summary
Agent Sandbox is a Kubernetes SIG Apps subproject that adds a `Sandbox` CRD and controller for "isolated, stateful, singleton workloads": one pod with a stable hostname, optional persistent storage, scheduled deletion and pause/resume, isolated by a pluggable runtime (gVisor or Kata via `RuntimeClass`). Extension CRDs add templates, claims and pre-warmed pools so an agent can get a ready sandbox in well under a second instead of waiting for pod scheduling and image pull. It is the vendor-neutral, upstream-Kubernetes answer to "agents don't fit Deployments or StatefulSets", and has reached v1 (API `agents.x-k8s.io/v1beta1`). Open-source suspend today means "delete the pod, keep PVC and identity" (disk state survives, memory does not); memory-level snapshot/restore exists only through GKE Pod Snapshots, and auto-suspend on idle and scale-to-zero are still on the roadmap.

## Detailed notes

### Core API (README)
- `Sandbox`: declarative API for a single, stateful pod with stable identity (hostname/network), persistent storage that survives restarts, and lifecycle management (creation, scheduled deletion, pausing and resuming).
- Scope note: it is a *sandbox orchestrator*; low-level isolation is delegated to "Sandbox Runtimes" (gVisor, Kata Containers) selected via `RuntimeClass`.
- Motivation: Deployments (stateless replicas) and StatefulSets (numbered stable sets) don't fit dev environments, agent runtimes for untrusted LLM-generated code, RL/evaluation (SWE-bench, R2E-Gym, Ray), notebooks, and single-pod services. Approximating with StatefulSet(size 1) + Service + PVC is "cumbersome" and lacks lifecycle features like hibernation.
- Desired characteristics: strong isolation (kernel + network), deep hibernation (save state to persistent storage, maybe archive the object), automatic resume on network connection, efficient persistence, memory sharing across sandboxes (runtime-dependent), rich identity, programmable by agents.
- Install: one manifest (`sandbox-with-extensions.yaml`) or Helm; requires Kubernetes 1.25+ with CRD CEL validation (1.29+ recommended). Go SDK, Python SDK (`k8s-agent-sandbox`), optional Sandbox Router (HTTP reverse proxy to sandbox pods, needed where port-forwarding is unavailable, e.g. gVisor/Kata).

### Extensions
- `SandboxTemplate` (reusable blueprint), `SandboxClaim` (request a sandbox from a template, adopting one from a pool), `SandboxWarmPool` (pre-warmed sandboxes, refilled automatically).
- Performance guide: burst warm adoption ~300 claims/s per cluster at p90 ≤ 200 ms; sustained adoption with concurrent refill ~70–85 sandboxes/s per pool; shard pools above ~30 claims/s or ~500–1,000 replicas. A claim that sets `spec.env` or `spec.volumeClaimTemplates` cannot use a warm pod and always cold-starts. Each Sandbox object is ~10 KB in etcd, so mass refills stress the API server (APF insulation guide provided).

### Suspend/resume (KEP-0694, beta)
- Alpha used `spec.replicas: 0|1` (the `/scale` subresource, usable by HPA/KEDA). Beta replaces it with `spec.operatingMode: Running | Suspended`.
- Suspended = controller gracefully deletes the pod but keeps PVCs and the stable network identity; Running = recreate the pod from the original template and rebind the PVCs. So process memory is lost; only disk state survives. A full suspend/resume + "Snapshot Provider" KEP is separate (PR #762).
- Rejected alternatives documented: aggregated API server with `/suspend` subresource (too much operational complexity), ephemeral action CRs, a boolean, overloading `replicas: 0` (risk of silently writing memory dumps for "deleted" pods), suspension gates.

### Memory snapshots (GKE only)
- Site docs: `PodSnapshotSandboxClient` (Python only) can "freeze" a gVisor sandbox (filesystem and memory) and restore it, via GKE's `podsnapshot.gke.io` CRDs; requires a GKE cluster with a gVisor node pool. Not available upstream/off-GKE.
- Example `podsnapshot-golden-warmpool`: snapshot one primed sandbox (cloned repo, warmed cache, model in RAM) and have every warm-pool member boot already restored from it, so N claims start from that live state.
- Example `hermes-agents-as-a-service` (referenced) suspends/resumes with disk state only.

### Scale to zero
- Example `keda-scale-to-zero`: KEDA `ScaledObject` with `minReplicaCount: 0` scales a `SandboxWarmPool` (which exposes `/scale`) to zero on the claim rate, so an idle pool costs nothing; native HPA could not then scale to zero (but see S-265: beta in Kubernetes 1.37).
- Roadmap 2026 (planned): auto suspend/resume on inactivity/traffic, scale to zero, claim latency 200 → 100 → 50 ms, 1000+ claims/s, TTL auto-deletion, network-policy attach at claim time, identity at claim time, MCP server, multi-sandbox per pod, TypeScript SDK. Done: v1beta1 as the only served API.

### Agent examples
- 70+ examples, including `claude-code-sandbox` (headless `claude -p` driven by the Python SDK, warm-pool claim, suspend between turns with PVC-backed `~/.claude` and `/workspace`, API key from a Secret), `opencode-sandbox`, `aider-sandbox`, `ci-runner-sandbox`, `playwright-sandbox`, `firecracker-sandbox`, `kata-aks-sandbox`, `nitro-eks-sandbox`, `kueue-agent-sandbox`, `multi-cluster-fleet`.

### Google posts
- Launch (2025-11-11, Kallogjeri & Glottmann): warm pools aim to cut cold start to under one second; backend-agnostic (gVisor, Kata); `SandboxClaim` lets frameworks like ADK or LangChain obtain a sandbox without provisioning details.
- GKE GA (2026-05-20, Royal & Hockin): Pod Snapshots suspend idle agents and resume "in seconds"; GKE allocates 300 sandboxes/s per cluster, 90% within 200 ms; "standby capacity buffers" (suspended VMs) as a cheaper cold pool behind the warm pool; reports 16x growth in sandboxes on GKE in under five months; customers LangChain and Lovable. No pricing beyond normal GKE.

## Key quotes
- "agent-sandbox enables easy management of isolated, stateful, singleton workloads, ideal for use cases like AI agent runtimes and reinforcement learning." (README)
- "this approach is cumbersome and lacks specialized lifecycle management like hibernation." (README, Motivation)
- "The controller will explicitly *not* delete any attached PersistentVolumeClaims (PVCs) or stable network identities (Services)." (KEP-0694, Implementation Plan)
- "Snapshot/suspend/resume support is Python-only for now." (site docs, Sandbox Snapshots)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Kubernetes was built for stateless replicas; agents differ (brief Q8) | README contrasts Deployments/StatefulSets with singleton stateful sandboxes and names agent runtimes as a target | ✅ confirmed |
| Kubernetes can hibernate idle agents | Upstream: suspend = delete pod, keep disk; memory snapshots only on GKE; auto-suspend planned | ⚠️ differs (partial, GKE-only for memory) |

## Relevance to our framework
- **(a) Factory deployment per client size:** irrelevant for solo/VPS; for SMB/enterprise clusters (Line B installed) it is the standard, upstream way to give each runner a sandbox, so a Kubernetes backend for `Runner.sandbox` should emit `SandboxTemplate` + `SandboxWarmPool` + `SandboxClaim`, not hand-rolled StatefulSets.
- **(b) Agent sandboxes:** isolation = `RuntimeClass` (gVisor/Kata), matching our `sandbox.type: container|microvm`. Start time: warm pools give sub-second claims, but only if the claim doesn't customise env/volumes, so inject task config after claim (via the SDK/router), not via claim env. Idle cost: suspend keeps PVC + identity and frees CPU/RAM; design runners to be restartable from disk (session state on PVC, as the Claude Code example does). Fork: golden-snapshot warm pools are the closest thing to "fork from a primed state", but GKE-only.
- **(c) Booting client apps:** one Sandbox = one pod; multi-service apps either run inside the pod (Docker-in-sandbox/compose) or need several Sandboxes; the roadmap's multi-sandbox-per-pod and router are not there yet.
- **(d) Thin and vendor-neutral:** Apache-2.0, upstream SIG project, v1, runs on any conformant cluster (examples for GKE, AKS, EKS, kind). The vendor-specific parts (pod snapshots, standby buffers) should stay optional. Maturity: v1 API, fast-moving (v1.0.12), Google-led.
