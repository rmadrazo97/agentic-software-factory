# Software Factory (Chipagosfinest/software-factory)

> **Source record**
> - **ID:** S-037
> - **Author / org:** Alec Gutman (GitHub user `Chipagosfinest`; name from the LICENSE copyright line)
> - **Type:** repository
> - **Date:** created 2026-03-07; last push 2026-11-23; README badge "updated 2026-11-16"; `docs/index.json` generated 2026-11-23 (142 docs)
> - **URL:** https://github.com/Chipagosfinest/software-factory (files read via raw.githubusercontent.com: README.md, AGENTS.md, LICENSE, docs/index.json, docs/project/reference-implementation.md, docs/landscape/github-ecosystem.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README, AGENTS.md, the docs index, the reference-implementation page and the GitHub-ecosystem landscape page read. The `src/` code, `.github/` contents and the 80+ practitioner/pattern docs were not read (the repository could not be listed: GitHub's repo/contents API was not available in this session and git was not used).
> - **Cited in:** landscape/03 (row "Chipagosfinest/software-factory")
> - **Content policy:** full text excerpts allowed (license: MIT, © 2026 Alec Gutman); only short excerpts used

## Summary
Despite our docs calling it a "blueprint for integrating agentic factories into the 2026 GitHub ecosystem", the repository is primarily a **research corpus** on agent-native software delivery (GitHub description: "9 topology patterns, 4 design dimensions, 20+ company case studies ... failure modes, agent security. Working reference implementation."; 11 stars, MIT). It contains pattern hubs (background agents, harness engineering, verification, orchestration, governance and safety, memory, self-improvement), ~80 practitioner profiles, landscape pages, weekly signals and a machine-readable `docs/index.json` for agents. It also includes a **TypeScript reference prototype**: a webhook-driven pipeline (Hono, BullMQ/Redis, OpenRouter, Octokit GitHub App, SQLite audit log, Docker/git worktrees) with five agents (PR reviewer, CI debugger, security patcher, incident responder, merge resolver) behind a five-layer governance stack. Per its own audit, only the PR-reviewer path completes a real GitHub mutation. GitHub Agent HQ, `.github/agents/` profiles and `gh aw` appear in a landscape page as a **recommended future integration path**, not as something the prototype uses.

## Detailed notes

### Corpus structure (README, AGENTS.md, index)
- Loop: Spec -> Agent -> Harness/verify -> Merge -> Learn -> Spec.
- "When to use what" decision map from situations to patterns (e.g., many independent tasks -> background agents; runaway spend/blast radius -> governance and safety; objective metric keeps a loop running -> self-improvement), with example teams (Stripe Minions, Spotify Honk, Ramp Inspect, StrongDM, Paperclip, etc.).
- Practitioner profiles by category: enterprise in-house factories 21, coding-agent vendors 30, open-source agents 11, infra and sandboxes 9, review and verification 5, orchestration 4.
- `docs/index.json` v2: 142 docs (81 practitioner, 28 pattern, 13 hub, 6 landscape, 5 project, 4 reference, 3 case-study, 2 signal); contributors must run `npm run check:index`.

### Reference implementation (docs/project/reference-implementation.md)
- Topology: "Pipeline topology with One-Shot Tree dispatch"; GitHub webhooks/cron/Linear issues -> Event Router -> BullMQ -> worker -> agent. A Symphony-style orchestrator path (Linear poll -> reconciler -> workspace) exists but is disabled by default and not wired end to end.
- Agents and status: PR Reviewer posts reviews; CI Debugger, Security Patcher, Incident Responder and Merge Resolver return diagnoses/proposed actions only (no edit/commit/push/PR yet). Codebase audit dated 2026-07-16.
- Governance layers on every run: global daily budget (default $20/day, warn at 80%), executor gate kill switch (`executor_gate.json`, hot reloaded), per-agent governance (file patterns, max files/lines, cost limit, PR rights), per-API circuit breakers (3 failures, 60 s half-open), timeouts (default 300 s). Another page mentions a $2/run default cap.
- Model neutrality via OpenRouter; sandboxing via Docker/git worktrees.

### GitHub ecosystem page (docs/landscape/github-ecosystem.md)
- Summarizes Agent HQ/Mission Control, Agentic Workflows (`gh aw`, Markdown compiled to Actions), Copilot coding agent, agentic code review, custom agents in `.github/agents/`, Actions as agent runtime, GitHub MCP server, enterprise AI controls.
- "Recommended Integration Path": now use webhooks + GitHub MCP server; next define the factory's agents as `.github/agents/` profiles and use Agentic Workflows for lightweight continuous tasks; later register agents in Agent HQ and use the Copilot SDK.
- Accuracy note: the page dates Agent HQ to "February 2026", while GitHub's own announcement is dated 2025-10-28 (see `github-copilot-agents.md`). Treat its dates as secondary.

## Key quotes
1. "A research corpus on agent-native software delivery: how teams wire coding agents, what they verify before merge, and which topologies show up in production." (README, MIT)
2. "Only the PR-reviewer path currently completes its intended GitHub mutation." (reference-implementation.md, MIT)
3. "Next: Define Software Factory agents as `.github/agents/` profiles for repo-level customization. Use Agentic Workflows for lightweight continuous tasks (triage, documentation)." (github-ecosystem.md, MIT)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Blueprint for integrating agentic factories into the 2026 GitHub ecosystem | Primarily a research corpus plus a partial TypeScript prototype; GitHub integration is a documented recommendation | ⚠️ differs (mischaracterized) |
| Uses GitHub Agent HQ | Agent HQ described as a "later" integration step; not used by the prototype (based on docs read) | ❌ not in source as an implemented feature |
| Uses `.github/agents/` profiles | Listed as the "next" step; no evidence in files read that profiles exist in the repo | ⚠️ recommended, not shown implemented (repo tree not inspected) |
| Uses agentic workflows (`gh aw`) | Recommended for lightweight tasks; not shown implemented | ⚠️ recommended, not shown implemented |
| Heavy dependence on GitHub features released in 2026 | Prototype depends on GitHub webhooks/App, BullMQ, OpenRouter, Linear; the GitHub agent features are optional future steps, and Agent HQ dates from Oct 2025 | ❌ not supported |

## Relevance to our framework
- Valuable as a **secondary research index** (pattern hubs, practitioner catalog with citations, decision map) that can seed our own source collection; claims inside it should be re-verified against primary sources.
- The prototype's **five-layer governance stack** (global budget, kill switch, per-agent change limits, circuit breakers, timeouts) is a compact, reusable checklist for our governance/safety plane.
- Our landscape row should be rewritten: it is a corpus + partial prototype, not a GitHub-native blueprint.
