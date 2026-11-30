# Agent Substrate: zero-trust sandboxing for millions of agents on Kubernetes (repo + architecture doc + GKE docs + Google announcements)

> **Source record**
> - **ID:** S-264
> - **Author / org:** agent-substrate project (started by Google; donated to CNCF at Sandbox level, announced 2026-11-05)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** repository at commit `081ef6d` (2026-11-28), latest tag v1.0.1; first announced 2026-05-20; GKE/ACE post 2026-10-22; CNCF donation post 2026-11-05
> - **URL:** https://github.com/agent-substrate/substrate (+ https://docs.cloud.google.com/kubernetes-engine/ai-ml/about-agent-substrate, https://cloud.google.com/blog/products/containers-kubernetes/bringing-you-agent-sandbox-on-gke-and-agent-substrate, https://cloud.google.com/blog/topics/ai-infrastructure/introducing-agent-compute-engine-and-expanded-agent-governance, https://opensource.googleblog.com/2026/11/sandboxing-untrusted-ai-agents-at-scale.html)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README and docs/concepts/architecture.md from a shallow clone); 🟡 the GKE docs page and three Google blog posts were read via fetch summaries, so their wording is paraphrased except where quoted
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (repository Apache-2.0)

## Summary
"Agent Substrate" exists: it is Google's open-source runtime (Apache-2.0, v1.0, now a CNCF Sandbox project) that maps many stateful "actors" (agents) onto a small pool of pre-started "worker" pods, snapshotting an idle actor's memory and filesystem out of the worker and restoring it onto any free worker when a request arrives. It bypasses the Kubernetes scheduler for the hot path (a small, focused control plane handles suspend/resume; Kubernetes only provisions the worker pods) and claims under-500 ms resume, 500+ activations/s and 10x density versus one-pod-per-agent. Every actor runs in gVisor or a Cloud Hypervisor microVM, with per-actor SPIFFE identity, default-deny networking and credentials injected by an egress gateway outside the sandbox. It is the clearest real system built exactly for the "isolated, stateful, single-instance, idle-heavy" workload, but it is young, complex (own API server, Postgres, Envoy, node daemon) and its memory snapshots drop open network connections.

## Detailed notes

### What it is (README, architecture)
- "Low-opinion runtime, not an agent SDK"; framework-agnostic (ADK, LangChain, Claude Code, Codex, Antigravity, MCP servers run unchanged as OCI images).
- Problem statement: agent-like workloads are bursty, spend most of their time waiting (unbounded), run untrusted logic so they are single-tenant sandboxes, and there are very many of them.
- Approach: "starts with suspend and resume". Idle actor → suspend (free resources). Event arrives → assign to a pre-started worker pod → resume there. Multiplex many actors onto fewer workers (demo: ~250 actors on 8 pods; README claims 10x–30x oversubscription).
- Focused control plane (`ate-api-server`, gRPC; authz per "atespace" via embedded OpenFGA; mTLS/OIDC) handles high-QPS suspend/resume; Kubernetes handles low-frequency worker provisioning (`WorkerPool` CRD reconciled into Deployments).
- Agent-aware routing: an Envoy-based router traps inbound traffic and resumes the target actor; "request parking" holds requests while the pool is saturated instead of returning 503.
- Node daemon `atelet` coordinates snapshots; `ateworker-gvisor` runs `runsc` checkpoint/restore inside the worker; `ateworker-microvm` does the same for Cloud Hypervisor VMs.
- Trade-offs stated: suspend/resume at scale becomes a large data-management problem; local snapshot copies are kept for fast re-resume on the same node, async suspends can lose state if the node dies before upload.
- North-star targets: 100 ms p95 activation, 1 billion agents per cluster, 1000 wakeups/s.
- Security: plain Linux containers not supported; every actor in gVisor or microVM; short-lived SPIFFE X.509 per actor; zero credentials inside the sandbox (egress gateway injects them); default-deny networking; pluggable policy enforcement point at the edge.
- Status: 1.0 with API/CLI/config compatibility promise; supports latest and previous Kubernetes minor; README still calls the project "VERY young". Uses Postgres for its state.
- Ecosystem: Google's Agent Executor (`google/ax`) and kagent (S-197) build on it.

### GKE docs (About Agent Substrate on GKE)
- Concepts: Actor, ActorTemplate, Worker, WorkerPool. The *calling application* decides when to suspend (e.g. a coding agent after it goes idle); resume is triggered by a request addressed to the actor; restore is described as under a second.
- Contrast with Agent Sandbox on GKE: one dedicated pod per agent is limited by scheduler throughput and pod start latency; Kubernetes doesn't hibernate pods.
- Limits: GKE Standard only (no Autopilot), 1.37+; no GPU passthrough and gVisor can't snapshot live CUDA contexts; open connections (database sessions, MCP connections) are not preserved across suspend, so agent code must reconnect; above ~800 sandboxes per node kernel limits must be raised; needs a snapshot bucket. Idle agents use no CPU or memory; no separate price (you pay for the GKE nodes).

### Google announcements
- 2026-05-20 (Royal & Hockin): Substrate pairs Agent Sandbox's runtime and snapshotting with a minimal control plane for "millions of sub-second tool calls" that would overwhelm a standard control plane.
- 2026-10-22 (Agent Compute Engine post): Substrate is the open-source, any-Kubernetes counterpart of Google's managed Agent Compute Engine (microVMs on Titanium, copy-on-write memory sharing, checkpoint/restore of idle microVMs; preview "in the coming months"). Benchmark: 200,000 agents, 500 activations/s, under 500 ms suspend/resume; up to 10x density. Nous Research runs Hermes Enterprise on it.
- 2026-11-05 (Rahman & Royal): Substrate and gVisor donated to CNCF (Sandbox), with OpenRL. Agents can spend 90–95% of their time waiting on inference, APIs or human review; they use zero CPU while waiting but hold state (runtimes, local git repos, uncommitted edits, tool sessions), so killing the container is not an option. Serverless cold resumes described as exceeding 20 s; always-on dedicated pods as unsustainable around ten thousand active users.

## Key quotes
- "Because agents spend most of their lives waiting on models, tools, or humans, Substrate snapshots idle actors out of memory and restores them when a request arrives." (README)
- "Agent Substrate starts with suspend and resume." (architecture.md)
- "we trade one problem (many idle Pods consuming resources) for another." (architecture.md, Trade-offs)
- "an agent can spend 90% to 95% of its time waiting for model inference" (Google Open Source Blog, 2026-11-05)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Google's "Agent Substrate" exists (Q8 brief: "if it exists") | Exists: Apache-2.0 repo, v1.0.1, GKE install docs, CNCF Sandbox donation announced 2026-11-05 | ✅ confirmed |
| Idle agents can cost nothing while keeping state | Memory + filesystem snapshotted, worker freed; but open connections are dropped and suspend must be triggered by the caller | ✅ confirmed with caveats |

## Relevance to our framework
- **(a) Factory deployment:** not for solo/startup tiers (needs Kubernetes, Postgres, Envoy, node daemons, object storage, kernel tuning). Only consider for a large enterprise or managed Line A fleet with thousands of concurrent agents.
- **(b) Agent sandboxes:** the best pattern match for idle cost: actor/worker split, suspend when the harness decides the turn has ended, resume on the next message. Lessons to adopt even without Substrate: (1) the *harness* owns the "idle" decision (our factory knows when a run is waiting on a human/model), (2) reconnect-on-resume for MCP/DB connections, (3) credentials outside the sandbox via an egress proxy (matches our `egress`/`allowHosts`), (4) per-agent identity.
- **(c) Booting client apps:** one actor is one sandbox; GPU and multi-service apps aren't covered; client apps that need GPUs or long-lived connections are a poor fit for memory snapshots.
- **(d) Thin and vendor-neutral:** open source and CNCF-bound (good), runs on any Kubernetes, but heavy and Google-led; treat as an optional `Runner.sandbox` backend behind our own interface, not a dependency. Maturity: 1.0 but "VERY young"; numbers are vendor claims.
