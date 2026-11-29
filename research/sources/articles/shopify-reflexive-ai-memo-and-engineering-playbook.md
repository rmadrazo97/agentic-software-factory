# Reflexive AI usage is now a baseline expectation at Shopify (+ "Inside Shopify's AI-first engineering playbook")

> **Source record**
> - **ID:** S-070
> - **Author / org:** Primary: Tobi Lütke (CEO, Shopify), internal memo to all staff. Secondary: Bessemer Venture Partners Atlas editors, interview with Farhan Thawar (VP & Head of Engineering, Shopify)
> - **Type:** article (memo, published in full on Shopify's careers site and posted by Lütke on X; plus an interview-based operating guide)
> - **Date:** memo sent March 2025, posted publicly 2025-04-07; Bessemer interview 2026-04-02
> - **URL:** memo https://www.shopify.com/careers/candidate-guide/ai-usage (X post: https://x.com/tobi/status/1909251946235437514); interview https://www.bvp.com/atlas/inside-shopifys-ai-first-engineering-playbook
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (memo full text from Shopify's careers page, the X post itself only links to an image; Bessemer article read in full)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Two first-hand layers on how Shopify organizes people around AI. The 2025 **memo** is the policy layer: AI use is a baseline expectation for *everyone* (executives included), AI must dominate the prototype phase, AI usage enters performance and peer reviews, and teams must show why AI cannot do the work before asking for headcount ("What would this area look like if autonomous AI agents were already part of the team?"). The 2026 **interview** with Farhan Thawar is the operating layer: a central LLM proxy with per-person cost visibility, MCP connectors that reuse the user's own auth, an internal one-click hosting tool ("Quick") for non-engineers' "n-of-1" apps, culture-led adoption, weekly demos as the productivity signal, revert rate as the quality signal, and a hard rule that **no code merges without a senior human reviewer**, which Thawar admits is now a big bottleneck.

## Detailed notes
### Memo (Lütke, March 2025)
- Framing: Shopify must be "absolutely ahead"; AI is a "thought partner, deep researcher, critic, tutor, or pair programmer". He used agents to prepare his own Summit talk as an invitation to tinker.
- **Using AI effectively is a fundamental expectation of everyone.** Opting out is not viable; "stagnation is slow-motion failure".
- **AI must be part of the GSD prototype phase** (GSD is Shopify's project process); prototypes are for learning.
- **AI usage questions added to performance and peer review.** Learning to prompt and load context is a non-obvious skill; peers give feedback.
- **Self-directed learning, but share what you learned.** Tools pre-provisioned (internal chat, LLM proxy, Copilot, Cursor, Claude Code). Monthly business reviews and product cycles dedicate time to AI integration.
- **Headcount rule:** before asking for headcount, teams show why AI cannot do it; ask what the area would look like with autonomous agents already on the team.
- **"Everyone means everyone"**, including the executive team.

### Interview (Thawar, April 2026), ten takeaways
1. **Standardise infrastructure, not tools.** A central LLM proxy routes all requests (Claude Code, Copilot, Cursor, Codex, Gemini experiments) to multiple providers. Bulk token buying; usage visible by team, project and person; an alert fires if someone spends more than $250 of tokens in a day, which leadership investigates with curiosity (often finding ambitious work, e.g., refactoring large parts of the mobile codebase) rather than blocking.
2. **Connect AI to internal systems** via MCP (wiki, GSD, data warehouse, Salesforce, Slack, Google Workspace). Access control stays intact because the AI goes through the user's own auth flow. Internal and vendor MCP servers must meet the same reliability/testing bar as other core systems.
3. **Make internal tools easy to build and deploy:** "Quick" lets anyone drop a JS/TS/HTML file, give it a URL and deploy an internal app. Sales, support and finance build "n-of-1" tools without engineering (e.g., a merchant briefing dashboard sent before a meeting).
4. **Allow many tools** because no winner is clear yet.
5. **Culture plus tooling.** When Cursor launched internally, sales, finance and HR adopted it unexpectedly. Leaders post their AI work as leverage ("look how lazy I am"), not brilliance. Enablement: onboarding, setup guides, MCP connections, internal prompt library. Biannual performance reviews assess how quickly people turn to AI when they hit a problem.
6. **Clear ownership:** a small ML infrastructure team (about six engineers) runs the proxy and removes friction; it does not dictate usage.
7. **Output ≠ productivity:** an intern's six-line deletion saved about $600k/year; LOC and PR counts are weak signals.
8. **Weekly demos** are the main progress signal. Thawar estimates ~20% productivity gain while costs rise non-trivially; goal is "superpowers", not workforce reduction.
9. **Quality:** revert rate tracked; PR counts rose slightly without revert rate rising. A senior engineer reviews every merge; AI may not check in code automatically; human review is becoming a big bottleneck, accepted as a necessary safeguard.
10. **Security:** AI as a pairing partner for vulnerability hunting (with explicit prompts, e.g., multi-tenant ownership checks), not as a reason to trust AI code.
- **Comprehension debt** is his top long-term risk: engineers must understand two or three layers below where they work; personal/internal tools need less scrutiny than core commerce infrastructure.
- **Agentic future:** senior engineers run ~10 agents in parallel and review/discard/merge; others run long critique loops with a single model. Engineers shift from writing every line to directing and evaluating.

## Key quotes
1. "Reflexive AI usage is now a baseline expectation at Shopify." (memo)
2. "Before asking for more Headcount and resources, teams must demonstrate why they cannot get what they want done using AI." (memo)
3. "We still require a human PR reviewer, which is now becoming a big bottleneck because if lots of code is being generated by AI, more time is needed to review the code." (Thawar, §9)
4. "You shouldn't abdicate the thinking," … "You should abdicate the toil." (Thawar, comprehension debt)
5. "If you don't figure out how to harness agents in 2026, you'll be behind." (Thawar, key takeaways)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1: humans approve changes (governed, not dark) | Shopify requires a senior human reviewer on every merge and does not let AI check in code automatically, while acknowledging the bottleneck | ✅ confirmed (contrast with S-069 Intercom) |
| S-014 / F-001: comprehension debt is a key risk | Thawar names comprehension debt as his #1 long-term risk; "2–3 layers below" rule | ✅ confirmed |

## Relevance to our framework
- **Human hours, any employee:** the policy toolkit an enterprise client can copy: AI use as a performance expectation, an "agents-first headcount test", and leaders modelling use publicly. Pair it with a separate low-risk lane for non-engineers' "n-of-1" apps (Quick) rather than opening the product repo.
- **Platform patterns:** one LLM gateway for all tools (cost visibility per person/team/project; anomaly alerts investigated, not blocked) and MCP connectors that inherit the *user's* permissions. Both apply equally to human sessions and autonomous runs in our factory.
- **Review policy spectrum:** Shopify (senior human on every merge) vs Intercom S-069 (AI approves small PRs). Our framework should make this an explicit per-client, per-risk-tier setting.
- **Scrutiny by blast radius:** internal helper tools get light review; core systems get deep human oversight. Maps onto risk tiers.
- **Caveat:** the interview is a VC-published operating guide; numbers (20%, $600k, ~10 parallel agents) are Thawar's estimates.
