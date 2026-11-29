# Running Agents on Kubernetes with Agent Sandbox

> **Source record**
> - **ID:** S-263
> - **Author / org:** Janet Kuo and Justin Santa Barbara (Kubernetes Blog; post about the SIG Apps Agent Sandbox project)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-03-20
> - **URL:** https://kubernetes.io/blog/2026/03/20/running-agents-on-kubernetes-with-agent-sandbox/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes only (the Kubernetes blog is licensed CC BY 4.0, so fuller quotation would be allowed with attribution; we keep notes and short quotes)

## Summary
This is the earliest primary source we found that states the framing in our Q8 brief: agents are "isolated, stateful, singleton workloads" that are "mostly idle except for brief bursts of activity", so they need suspension and rapid resumption, which traditional Kubernetes primitives don't provide. The authors present the Agent Sandbox CRD (S-262) as the bridge, and argue that a one-second pod cold start is acceptable for microservice rollouts but breaks the continuity of an agent waking up, hence warm pools. Earlier wording of the same idea appears in Google's November 2025 launch post ("single-container, stateful, singleton workloads"), but that post does not discuss idleness; this blog is the first source we found that combines all four properties.

## Detailed notes
- **Shift:** early generative AI treated a model call as a transient, stateless function call (~50 ms, then terminate). Now "AI v2 eating AI v1": multiple coordinated agents run constantly, keep context, use tools, write and execute code, and talk to each other over long periods.
- **Kubernetes advantage and the abstraction gap:** Kubernetes is the natural host (extensibility, networking, ecosystem), but long-running autonomous agents are a new operational pattern.
- **The framing:** agents are isolated, stateful, singleton workloads acting as a workspace for an LLM; they need a persistent identity and a secure scratchpad for running (often untrusted) code; because they are mostly idle except for bursts, they need a lifecycle with suspension and rapid resumption.
- **Why not existing primitives:** a StatefulSet of size 1 + headless Service + PVC per agent works in theory but is an "operational nightmare" at scale.
- **Sandbox CRD offers:** strong isolation via gVisor or Kata (kernel and network isolation for multi-tenant untrusted execution); lifecycle management — a stateful workspace "may be idle for hours between tasks", and Agent Sandbox supports scaling idle environments to zero while resuming where they left off; stable hostname/network identity so agents can find each other.
- **Extensions:** starting a pod adds about a second; when an idle agent is invoked, a one-second cold start breaks interaction continuity. `SandboxWarmPool` keeps pre-provisioned pods; a `SandboxClaim` against a `SandboxTemplate` gets one immediately.
- **Close:** from a 50 ms stateless task to a "multi-week, mostly-idle collaborative process", Kubernetes extended with primitives for isolated stateful singletons can host both.

## Key quotes
- "AI agents, by contrast, are typically isolated, stateful, singleton workloads." (The Kubernetes advantage)
- "because these long-lived agents are expected to be mostly idle except for brief bursts of activity, they require a lifecycle that supports mechanisms like suspension and rapid resumption." (The Kubernetes advantage)
- "an AI agent operates as a stateful workspace that may be idle for hours between tasks." (Introducing Kubernetes Agent Sandbox)
- "a one-second cold start breaks the continuity of the interaction." (Scaling agents with extensions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Quoted opinion: agents are isolated, stateful, single-instance, idle-heavy workloads; Kubernetes was built for stateless replicas (Q8 brief) | Same four properties, nearly verbatim ("isolated, stateful, singleton"; "mostly idle except for brief bursts"), contrasted with stateless/replicated primitives | ✅ confirmed — origin found: Kuo & Santa Barbara, Kubernetes Blog, 2026-03-20 |
| Agent Sandbox scales idle agents to zero and resumes them where they left off | Claimed here; the repo (S-262) shows upstream suspend keeps disk only, and auto-suspend/scale-to-zero are still roadmap items | ⚠️ differs (blog is ahead of the shipped upstream features) |

## Relevance to our framework
- Gives us a citable primary source for the Q8 problem statement; cite this, not the paraphrase.
- **(b) Agent sandboxes:** the requirements list (isolation, stable identity, persistent scratch, suspend/resume, sub-second wake) is a good checklist for `Runner.sandbox` backends; our design should add "multi-service app boot" (F-007), which the blog does not cover.
- **(a)/(d):** the blog argues Kubernetes is the natural host; for our solo/VPS tier that is overkill, so treat it as the top tier of a backend ladder, not the baseline. Note the gap between the blog's claims and shipped upstream behaviour (S-262) before promising "resume exactly where it left off" to clients.
