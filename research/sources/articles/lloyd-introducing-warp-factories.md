# Introducing Warp Factories - open, flexible infrastructure for building your software factory

> **Source record**
> - **ID:** S-018
> - **Author / org:** Zach Lloyd, Warp
> - **Type:** article (company blog / product launch)
> - **Date:** 2026-08-18
> - **URL:** https://www.warp.dev/blog/open-infrastructure-for-building-a-software-factory
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (article body; images/captions only partially)
> - **Cited in:** landscape/01 §3 (Warp Factories, ZDR, sovereignty); landscape/03 (Warp Factories row); deep-dives/delivery-workflow/git-and-version-history.md (Warp row, "% of PRs automated")
> - **Content policy:** notes only (copyrighted)

## Summary
The launch post for Warp Factories, a closed-beta product that provides infrastructure for companies to run their own cloud software factories. It restates the two problems with laptop-based interactive agents (unclear ROI; governance/security) and presents factories as version-controlled code, with a "foreman" orchestrator, agents per assembly-line step, computer-use verification, multi-model and multi-harness support, metrics, scorers, observer-driven self-improvement, benchmarks, a control-room app, a Factory MCP and "AI sovereignty" (own data, inference, compute; ZDR). It states that Warp automates about 30% of its own tasks through factories.

## Detailed notes
- **TL;DR:** any model/any harness; evals and benchmarks on your own data; built-in self-improvement and memory; set up a triage→spec→implement→review→verify factory in under five minutes; AI sovereignty; factories defined as code; closed beta with $10k usage credit for qualified orgs.
- **Problems with interactive agents:** (1) measuring and improving ROI (open-weight models should be in the mix); (2) governance: every engineer installs bespoke agents with access to everything they are logged into; no standard skills/MCPs; agent "data exhaust" is lost.
- **Cloud software factories:** an automation loop around the SDLC (triage, spec, implement, review, verify, monitor) with humans at key decision points; predicted to be as ubiquitous as CI/CD. "At Warp we are currently automating about 30% of our tasks through our factories." Build-it-yourself (SDK in Docker + web/Slack app) is easy to start but hard to scale.
- **Factory definitions as code:** compared to Terraform (roll back/forward, canary, test); enables agentic changes to the factory. Components: one or more repos per product; agent definitions per step (triage, implementation, verification, …); all agents can use Linux/Mac computer use; verification videos saved to PR descriptions.
- **Workflow:** work enters from Slack, Linear/Jira/GitHub issues, terminals/IDEs/local agents via the Factory MCP; a trigger wakes the **foreman** orchestrator, which spawns subagents and chooses model, harness and context per subagent. Worked example: Sentry-integrated monitoring agent creates a Linear ticket → triage → implementation with computer-use verification → code-review agent → auto-merge or human review depending on policy. Humans can step in at any point or pull work locally. Can be adopted piecemeal.
- **Multi-model, multi-harness:** Warp's own agent (incl. open-weight models), or Claude Code/Codex directly.
- **Metrics, evals, self-improvement:** queryable metrics (throughput, cost, quality, ROI) via control room, API and MCP; scorers (tokens, code quality, defects, custom). With self-improvement enabled, "observer" agents score a share of runs and, since definitions are code, open PRs to improve the factory (knobs: model/harness, context, skills). Benchmarks compare fixed tasks across configurations.
- **Other:** control-room web app (kanban of work items, live runs), Factory MCP for any coding agent, custom agents (e.g., periodic dead-code removal), integration with Warp Terminal/CLI.
- **AI sovereignty:** host all data exhaust (conversations, evals, memories) yourself or with Warp; prohibit training on your data through ZDR; "your software factory is a key competitive advantage".

## Key quotes
1. "At Warp we are currently automating about 30% of our tasks through our factories" (Cloud software factories section)
2. "In Warp, factories are defined as version-controlled code." (Factory definitions as code)
3. "Prohibit any kind of training or use of your data through ZDR" (AI Sovereignty)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| AI sovereignty incl. zero-data-retention (ZDR) | Confirmed here (not in the talk) | ✅ confirmed |
| Factory-as-code, versioned in Git | Confirmed ("version-controlled code", Terraform analogy) | ✅ confirmed |
| Observer agents propose PRs that fix the factory configuration | Confirmed | ✅ confirmed |
| "Automated 20–30% of Warp's own PRs" | "About 30% of our tasks" (tasks, not PRs; TechCrunch quotes Lloyd as "30 to 35%") | ⚠️ differs |
| Landscape/03: Warp Factories is closed source and requires a cloud environment | Closed beta, cloud product; self-hosting of data/inference/compute is offered | ✅ confirmed (with nuance) |
| Role files `roles/triager.yaml` etc. | Not mentioned; only "agent definitions" (a later post names `factory.yaml`) | ❌ not in source |

## Relevance to our framework
- **Control plane:** foreman/orchestrator choosing model+harness+context per subagent; triggers from existing tools; Factory MCP to bridge local and cloud agents.
- **Governance:** sovereignty requirements (self-hosted data exhaust, ZDR) as explicit design constraints.
- **Learning plane:** observer agents sampling a share of runs and opening PRs to the factory definition.
- **Caveat:** vendor launch post; the 30% figure is self-reported.
