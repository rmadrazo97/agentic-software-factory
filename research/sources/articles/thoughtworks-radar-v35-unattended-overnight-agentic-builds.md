# Unattended overnight agentic builds (+ related blips: Managed agents runtime, Agent pipeline responsibility)

> **Source record**
> - **ID:** S-075
> - **Author / org:** Thoughtworks Technology Advisory Board (Technology Radar, Volume 35)
> - **Type:** article (Technology Radar blips, "Techniques" quadrant)
> - **Date:** 2026-11-04 (Radar Vol. 35, November 2026)
> - **URL:** https://www.thoughtworks.com/radar/techniques/unattended-overnight-agentic-builds (+ https://www.thoughtworks.com/radar/techniques/managed-agents-runtime and https://www.thoughtworks.com/radar/techniques/agent-pipeline-responsibility)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all three blip texts. The other related blips linked from the page, e.g. "Coding agent swarms", "Spec-driven development", "Feedback sensors for coding agents", "Harness quality evaluation", were not opened)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Thoughtworks places "unattended overnight agentic builds" in **Trial**: give one coding agent a feature-sized task when the team leaves, review the result next morning. The blip treats "overnight" as a hard-to-fake maturity test: a team that can leave an agent coding unwatched overnight can also run autonomous work during the day. The practice has entry requirements (sandboxing, up-front specs, feedback sensors, a tested validation harness) because a night's output is too big a batch for line-by-line human review. Two sibling blips from the same volume fill in the operating model: **Managed agents runtime** (Trial) moves agents off developer laptops onto a platform that handles triggers, sandboxes, credentials, session state and observability; **Agent pipeline responsibility** (Assess) makes agents share the team's "keep the build green" accountability. Together they describe an authoritative, consultancy-level view of how a 24/7 factory slots into a human team's day.

## Detailed notes

**Unattended overnight agentic builds (Trial)**
- Definition: hand a coding agent a feature-sized piece of work when the team leaves in the evening; review what it produced the next morning.
- Thoughtworks has done this with epic-level features and with infrastructure tasks that run for hours.
- One agent is enough; no swarm is needed (it may use subagents).
- Division of labour on one Thoughtworks team: **daytime = humans collaborate on plans and specifications; night = agents code.**
- "Overnight" is the litmus test. A team that can do this will probably run similar jobs during the day; a team that won't leave an agent unwatched overnight probably isn't running fully autonomous daytime work either.
- Entry requirements, compared to Fowler's "microservice prerequisites" (pushing teams to meet them is much of the value): sandboxed execution; work specified up front (spec-driven development); feedback sensors so agents correct their own mistakes.
- Review: a night's work "can be too large a batch" for effective line-by-line review, so teams need a **harness they have tested** to validate changes instead of relying on human code review.
- Complements: run agents in a managed agents runtime; let agents keep the build green by fixing pipeline failures themselves.
- Ring rationale: Trial for teams with those foundations; for others, a goal that justifies building them.

**Managed agents runtime (Trial)**
- Run delivery agents on a platform that manages execution, infrastructure and operations rather than on a developer's workstation. The runtime hosts the loop and provides sandboxed compute, **triggers**, credential handling, session state and observability; teams define model, prompt, tools, skills.
- Long-running asynchronous work suits background agents that pick up tasks **from issues, pipelines or schedules** and submit PRs for review.
- Convergence: Cursor cloud agents, GitHub Copilot coding agent, OpenAI Codex cloud tasks; Claude Managed Agents as a general-purpose equivalent.
- Examples from Thoughtworks: its internal security team runs a **daily agent** that triages endpoint-detection false positives and proposes rule changes; at one client, custom agents on a self-hosted runtime run **in a continuous loop across multiple repositories**, fixing scanner-flagged code smells and upgrading dependencies with required code changes (an AMS-style always-on loop).
- "Managed" need not mean someone else's cloud; data residency/security may require an own platform. Treat the runtime as production infrastructure, with sandboxing and version-controlled agent definitions.

**Agent pipeline responsibility (Assess)**
- Bring coding agents into the team's accountability for a green build. An agent that cannot see build status cannot respect a "don't push on red" team agreement, and a human relaying failure logs into a chat becomes a "meat proxy".
- Recommendations: make build state part of the agent's context (pipeline status and logs via tools); enforce important rules mechanically with **pre-push and server-side gates** so agents cannot push broken changes; the higher commit rate is pushing teams towards **risk-tiered human oversight**; include agents' role in build policy during path-to-production mapping.

## Key quotes
1. "One Thoughtworks team spends the day collaborating on plans and specifications and leaves the coding to agents overnight." (Unattended overnight agentic builds)
2. "A night's work can be too large a batch to review effectively line by line, so teams need a harness they've tested to validate the changes instead of relying on human code review." (Unattended overnight agentic builds)
3. "An agent that can't see the build status can't respect a team agreement not to push on red, while a human relaying failure logs into a chat window becomes a meat proxy." (Agent pipeline responsibility)
4. "We recommend treating the runtime as production infrastructure, with agent sandboxing and version-controlled agent definitions." (Managed agents runtime)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1 "Governed, not dark": humans approve plans, architecture and factory changes | Humans own plans/specs in the day; overnight code is validated by a tested harness rather than line-by-line human review | ⚠️ partly differs: human governance moves to specs and harness, not to reading every diff |
| F-001 principle 7 "Isolation by default" (ephemeral sandboxes) | Sandboxed execution is a stated entry requirement; runtime should be treated as production infra | ✅ confirmed |
| Otherwise | Overnight/daytime split of work between humans and agents is new to our docs | New topic (Q9) |

## Relevance to our framework
- **Autonomous development:** the clearest "shift" pattern so far: humans spec by day, agents build by night, humans triage in the morning. "Can you leave it running overnight?" is a usable maturity gate for our L1→L3 ladder.
- **AMS:** the managed-runtime examples (daily security-triage agent; continuous multi-repo code-smell and dependency-upgrade loop) are concrete always-on maintenance jobs.
- **Human hours:** the human role in the day is planning/spec collaboration plus morning review; "agent pipeline responsibility" says agents must obey the same team agreements (no push on red) with mechanical gates, and warns against humans acting as "meat proxies" between CI and agents.
- Adoptable patterns: entry-requirement checklist before enabling unattended runs; build state as agent context; server-side gates for agents; risk-tiered human oversight.
