# Kubernetes building blocks for idle workloads: Checkpoint/Restore Working Group (CRIU), kubelet Checkpoint API, and HPA scale-to-zero (beta in v1.37)

> **Source record**
> - **ID:** S-265
> - **Author / org:** Kubernetes project — Radostin Stoyanov, Viktória Spišaková, Adrian Reber, Peter Hunt (WG announcement); Johannes Würbach (HPA post); Kubernetes docs (Checkpoint API)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** WG announcement 2026-01-21; HPA scale-to-zero post 2026-09-02; Checkpoint API docs page current at retrieval
> - **URL:** https://kubernetes.io/blog/2026/01/21/introducing-checkpoint-restore-wg/ (+ https://kubernetes.io/blog/2026/09/02/kubernetes-v1-37-hpa-scale-to-zero-beta/, https://kubernetes.io/docs/reference/node/kubelet-checkpoint-api/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both blog posts in full; Checkpoint API page via fetch summary with two verbatim quotes)
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (Kubernetes docs and blog are CC BY 4.0; we keep notes and short quotes)

## Summary
Three upstream Kubernetes pieces show how far plain Kubernetes is from hibernating idle agents. (1) The kubelet can checkpoint a running container to a tar archive (CRIU-based, beta and on by default since v1.30) but Kubernetes has no restore operation; it is framed for forensics and migration. (2) A Checkpoint/Restore Working Group formed in January 2026 to bring CRIU-style checkpoint/restore into Kubernetes, listing "interactive workloads such as Jupyter notebooks and AI chatbots" as a use case — i.e. work in progress. (3) HPA scale-to-zero became beta and on by default in v1.37, but only for workloads driven by an object/external metric such as a queue length, and Services do not buffer requests while zero pods are ready. Together: Kubernetes can scale *pools* to zero today, but transparent suspend/resume of an individual stateful agent is not upstream yet; that gap is what Agent Sandbox (S-262) and Agent Substrate (S-264) fill.

## Detailed notes

### Kubelet Checkpoint API (docs)
- `POST /checkpoint/{namespace}/{pod}/{container}` on the kubelet; optional timeout. Feature state: beta since v1.30, enabled by default (`ContainerCheckpoint` gate).
- The kubelet asks the CRI runtime to checkpoint; returns 500 if the runtime doesn't implement it. Archive stored under `/var/lib/kubelet/checkpoints/` as `checkpoint-<pod>-<container>-<timestamp>.tar`; contents depend on the runtime but typically include all memory pages, so may contain secrets.
- Restore is outside Kubernetes: the archive can be restored on a capable machine; there is no Kubernetes restore API on this page.

### Checkpoint/Restore Working Group (blog, 2026-01-21)
- New WG to integrate checkpoint/restore into Kubernetes. Use cases discussed: optimise resource use for interactive workloads (Jupyter, AI chatbots); faster start for apps with long initialisation (Java, LLM inference); periodic checkpoints for fault tolerance (distributed training); interruption-aware scheduling (preempt low-priority pods while keeping state); pod migration across nodes; forensic checkpointing.
- CRIU ecosystem named: CRIU, checkpointctl, criu-coordinator, checkpoint-restore-operator. Meets every second Thursday; Slack `#wg-checkpoint-restore`.

### HPA scale to zero (blog, 2026-09-02, Kubernetes v1.37)
- HPA with `minReplicas: 0` is beta and enabled by default (`HPAScaleToZero`), so scale-to-zero no longer needs an add-on (e.g. KEDA) or an alpha gate. Alpha dated back to v1.16; v1.36 added the `ScaledToZero` condition.
- Needs an object or external metric (e.g. queue lag via Prometheus Adapter); CPU/memory metrics vanish at zero pods, and the API server rejects `minReplicas: 0` with only resource metrics.
- Trade-off: cold start (observe metric, schedule pod, start app). Works when work waits in a durable queue; "Kubernetes Services do not buffer requests while no Pods are ready", so HTTP workloads need a separate buffering layer (the post names no specific one).
- Manual `replicas: 0` is still a pause the HPA will not override; default 5-minute downscale stabilisation window.

## Key quotes
- "Typically a checkpoint contains all memory pages of all processes in the checkpointed container." (kubelet Checkpoint API docs)
- "Optimizing resource utilization for interactive workloads, such as Jupyter notebooks and AI chatbots" (WG announcement, Motivation and use cases)
- "This works well when work can wait in a durable queue." (HPA post)
- "Kubernetes Services do not buffer requests while no Pods are ready, so HTTP and other request-driven workloads need a separate buffering layer." (HPA post)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Kubernetes offers container checkpoint/restore (CRIU) for suspending agents (Q8 brief, examples) | Checkpoint exists (beta, forensic framing); restore is not a Kubernetes API; a WG is working on integration | ⚠️ differs (checkpoint only; restore not upstream) |
| KEDA/Knative are needed for scale-to-zero | Native HPA scale-to-zero is beta and on by default in v1.37, for external/object metrics; HTTP still needs a buffer | ⚠️ differs (no longer needed for queue-driven workers) |

## Relevance to our framework
- **(a) Factory deployment:** on client clusters ≥ v1.37, the factory's *worker pools* (runner pools pulling from the factory's job queue) can scale to zero with a plain HPA on queue length — no KEDA needed. The factory's own API should stay at ≥1 replica (Services don't buffer).
- **(b) Agent sandboxes:** don't build on raw kubelet checkpoint/CRIU: restore isn't upstream, archives contain memory secrets, and the WG is just starting. For per-agent suspend use disk-state suspend (S-262) or runtime-level snapshots (gVisor in S-264); revisit when the WG ships a restore API.
- **(c) Booting client apps:** not directly relevant; checkpointing a booted multi-service app is a future "golden environment" option once restore exists.
- **(d) Thin and vendor-neutral:** these are upstream, vendor-neutral primitives (CC BY docs, Apache code); prefer them over add-ons when the client's Kubernetes version allows. Maturity: checkpoint beta since 1.30, HPA zero beta in 1.37, C/R WG early.
