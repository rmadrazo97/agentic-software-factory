# I Run a Solo Company with AI Agent Departments

> **Source record**
> - **ID:** S-123
> - **Author / org:** João Pedro Silva Setas (solo founder, Braga, Portugal)
> - **Type:** article (personal post on DEV Community)
> - **Date:** 2026-03-03
> - **URL:** https://dev.to/setas/i-run-a-solo-company-with-ai-agent-departments-50nf
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (article markdown via the DEV API; the 69 reader comments were skimmed only through a summary and are not relied on)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account from a solo founder running five small SaaS products with no employees. Instead of a chat bot or a dashboard, he runs the company from **one "management repo"**: eight role agents (CEO, CFO, COO, Marketing, Accountant, Lawyer, CTO, and an "Improver" meta-agent) are markdown files that GitHub Copilot's custom-agent modes load in his editor, with skills, a shared MCP memory graph and a sprint board as files. A COO agent runs a daily standup that checks errors, the board and fiscal deadlines and delegates; marketing posts autonomously; changes to agent definitions come back as proposals he reviews. The post is candid about limits (two-month revenue of €6.09, hallucinations, memory-file corruption) and shows what the interaction model looks like at the smallest company size: the founder is the only approver, and the repo is the interface.

## Detailed notes

### Setup
- Five products on Elixir/Phoenix/LiveView, deployed on Fly.io for under €50/month in total.
- Problem: one person has to cover marketing, accounting, legal compliance, operations, finance and tech; things slipped (missed deadlines, unposted content, nearly forgotten VAT filings).
- Each agent is a `.agent.md` file in `.github/agents/` of a management repo; GitHub Copilot loads the agent matching the mode he works in. A global `copilot-instructions.md` acts as the company "constitution" (identity, agent system, memory protocol, communication rules, product registry). Domain skills (`SKILL.md`, e.g. Portuguese tax, SaaS pricing) load automatically.
- Agents have real tools through MCP servers (X, dev.to, Sentry, scheduling, memory) and "the authority to act autonomously" in their domain.

### Coordination
- Shared persistent knowledge graph (JSONL via an MCP memory server) with typed entities (product, decision, deadline, client, metric, lesson).
- Trigger tables make agents consult each other (Marketing claims → Lawyer review; CFO pricing → Accountant; CTO infra → CFO cost). Call-chain tracking with a maximum depth of 3 and no call-backs prevents loops.
- **Daily standup** by the COO agent: check Sentry across all products, scan the sprint board, check overdue periodic prompts (weekly review, monthly accounting, quarterly VAT), read memory, delegate, produce a prioritised day plan.
- **Improver** reads logged lessons monthly, creates skills and updates other agents' instructions.

### Honest trade-offs
- Context windows: heavy data gathering is pushed to subagents.
- Hallucinations: the inter-agent review protocol (especially the Lawyer) was added after they caused problems.
- Concurrency: parallel memory writes corrupted the JSONL file; fixed by forking the MCP server (mutex, atomic writes, auto-repair on load).
- Agents execute well inside a domain but cannot tell when the domain itself is wrong; strategy stays with the founder.

### Month-2 numbers (self-reported)
- Revenue €6.09 (one subscriber); infrastructure ~€42/month; 84+ tweets and 5 articles; under an hour a week on marketing; no missed fiscal deadlines. Agent system cost €0 extra (included in an existing Copilot subscription); about 40 hours to build.

### What he would do differently
- Start with three agents (COO, Marketing, Accountant), not eight; invest in memory early; build cross-checking between agents from day one.

## Key quotes
1. "Each agent is a markdown file in `.github/agents/` inside my management repo."
2. "The agents are good at executing within their domain. They're bad at knowing when the domain is wrong."
3. "Start with 3 agents, not 8"
4. "structured execution with human judgment at the critical points."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none: our docs make no claims about solo-founder interaction models) | New topic for Q10 | — |

## Relevance to our framework
- **Company size.** **Solo (1–5).** One person is requester, approver and operator, so multi-user governance is irrelevant; what matters is a single place to talk to the system, a daily digest, and approval only on a few high-risk classes (money, legal, auth, agent self-modification).
- **Build vs reuse.** Everything was reused: an existing coding-agent harness in the editor, markdown agents and skills, MCP servers, a markdown board. The founder built only a fix for the memory server. This supports a **CLI/IDE-first MVP with factory-as-code in a repo** for solo clients; a chat adapter is a convenience here, not a requirement.
- **License and neutrality.** Notes only. The setup is tied to one harness's custom-agent format, which is the portability problem ADR-0002 anticipates (harness-neutral skill and role formats).
- **Integration pattern.** "Management repo" as the control surface: roles, skills, board and memory as files; a scheduled standup run that produces a day plan and delegates; self-modification proposed as reviewable diffs. For our framework: ship a scheduled daily digest as a first-class output, and treat agent-definition changes as PRs the owner approves. The low revenue figure is a reminder that agent structure does not substitute for product-market fit (compare S-122).
