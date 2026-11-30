# How we built LangChain's GTM Agent (+ "The components of building a company harness")

> **Source record**
> - **ID:** S-519
> - **Author / org:** LangChain: Vishnu Suresh and Jess Ou (GTM agent post); Harrison Chase and Caspar Broekhuizen (company-harness post)
> - **Type:** article (two blog posts)
> - **Date:** 2026-03-09 (GTM agent); 2026-10-24 (company harness)
> - **URL:** https://www.langchain.com/blog/how-we-built-langchains-gtm-agent (+ https://www.langchain.com/blog/components-building-company-harness)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for both posts; numbers and quotes checked against the GTM post's HTML
> - **Cited in:** —
> - **Agenda:** Q22, Q9
> - **Content policy:** notes only (copyrighted)

## Summary
The GTM agent is the first production case of the knowledge-factory loop in S-517 and the only one of LangChain's examples with outcome numbers. It drafts sales outreach from Salesforce, Gong, LinkedIn and web research, posts each draft to the rep in Slack for send / edit / cancel, and **learns from rep edits**: an LLM diffs the draft against the rep's version, extracts style observations, stores them per rep in PostgreSQL, a **weekly cron compacts** them, and patterns that hold "across enough reps" are codified into the default skill. Reported results from December 2025 to March 2026: lead-to-qualified-opportunity conversion up 250%, 3x pipeline dollars, about 40 hours per rep per month reclaimed. The company-harness post generalises LangChain's three internal agents (GTM, OpenSWE, Content Studio) into five shared components (location, identity, memory, code execution, scheduled runs) and calls memory the least-explored one. It matters to us because it shows that human review doubled as the learning signal, which is exactly where our factory already has a reviewer.

## Detailed notes

### GTM agent: problem and constraints
- Before: about 15 minutes of tab-switching per lead (Salesforce, Gong, LinkedIn, websites); no easy view of whether a teammate had already reached out.
- Goals: cut per-lead research and drafting time; lift conversion on marketing inbound. Non-negotiables: **no message sent without rep review**, and contact history checked before drafting. Wanted: personalisation by relationship stage, explainability, a learning loop from rep edits.

### Lead workflow
- Safety checks first (recent support ticket, a teammate's recent outreach), then research (Salesforce, Gong transcripts, LinkedIn; Exa web search when internal history is thin), then drafting with an **outbound skill** (playbook covering customer, warm and cold cases).
- Review in a Slack DM with send / edit / cancel buttons plus the agent's reasoning and sources; sending can queue follow-ups.
- Added later: a **48-hour SLA for "silver" leads**: if the rep neither approves nor declines within 48 hours, the draft sends automatically; the authors say it meaningfully increased follow-up.

### Account intelligence
- Reps own 50 to 100+ accounts. Every Monday the agent pulls Salesforce and BigQuery data plus public signals and writes two reports (sales expansion signals; deployed-engineer account health).
- Compiled subagents with constrained tool sets and structured output, one per account in parallel; Deep Agents harness (large tool outputs to a virtual filesystem; built-in planning enforcing a checklist); LangSmith Deployment for scaling and durable execution.

### Learning and memory
- When a rep substantively edits a draft, an LLM compares original and edited versions and extracts structured style observations (what changed, implied preference, optional quoted example).
- Stored in **PostgreSQL keyed per rep**; every future draft reads them first.
- A **weekly cron compacts** the memories so they do not bloat.
- Every send, edit and cancel is logged to LangSmith on the underlying trace; the team correlates writing patterns with opens and replies. When something holds across enough reps, it is codified into default behaviour; the outbound skill is refined over time.

### Evaluation
- Success criteria and a scenario library were defined in LangSmith before production code; external APIs mocked.
- Two levels in CI: rule-based assertions (tool choice, order, no duplicate drafts) and an LLM judge (tone, length, formatting); unexplained drift is treated as a bug. The eval suite catches regressions; the rep feedback loop drives improvement.

### Reported results (Dec 2025 → Mar 2026)
- Lead-to-qualified-opportunity conversion **+250%**; **3x** pipeline dollars.
- Follow-up on lower-intent leads **+97%**, higher-intent **+18%**.
- About **40 hours per rep per month** reclaimed, **1,320 hours** across the team.
- **50% daily, 86% weekly** active usage among sales team members.
- Adoption spread unplanned to engineers, customer success and AEs because the agent already had Salesforce, Gong, BigQuery and Gmail access. The authors call the project early.

### Company harness (Chase and Broekhuizen, 2026-10-24)
- Every internal team converged on the same primitives for a "multiplayer" company harness: **location** (Slack), **identity** (on-behalf-of the user for some services, own identity for others), **memory** (global and per user; agents decide the level; "least explored"), **code execution** (agent outside the sandbox, secrets via the sandbox's secret proxy), **scheduled runs** (a large, unquantified share of runs are cron or event-triggered).
- Agents: GTM Agent; OpenSWE (drafts PRs, reviews all PRs; acts as the user in chat and as its own GitHub app in background runs); Content Studio (blogs, images, slides, videos in house style; Notion as the user, Twitter with fixed company credentials limited to whitelisted users).
- All on Managed Deep Agents (open-source Deep Agents harness). No maintenance or curation process for knowledge is described; no numbers.

## Key quotes
1. (GTM, Key learnings) "Human-in-the-loop goes beyond safety. It turned out to be a data collection mechanism."
2. (GTM, Learning) "A weekly cron compacts these memories to keep them from getting bloated over time."
3. (GTM, Learning) "When something holds across enough reps, we codify it into the agent's default behavior."
4. (Company harness) "It has memory, scoped globally and/or at the user level"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / value 8: review capacity is the limit; people get a brief with evidence | Rep review is the gate and, at the same time, the learning signal | ✅ confirmed and extended |
| Context design, "In the pull request": a corrected run adds the lesson | Rep edits are diffed into lessons automatically, stored per rep outside the artifact | ⚠️ differs: theirs is a store, ours is a reviewed line in git |
| Value 6: no agent approves its own work | A 48-hour silence auto-sends low-tier drafts | ⚠️ differs: timeout-as-approval, which our merge tiers do not allow |

## Relevance to our framework
- **Planes:** observability and learning; intake lanes (scheduled account intelligence ≈ our `schedule` lanes).
- **Review as data:** our reviewers already leave signals the service records (merged, rejected, reverted, review rounds; context "The numbers"). The GTM result is evidence that the *content* of a human correction is the richest signal, which our design captures only in the run's own PR.
- **Per-person memory** (per-rep style) has no counterpart: our factory has one context per repo and refuses per-user memory stores (security, Memory).
- **Cross-person promotion** ("holds across enough reps" → default skill) maps to our factory-change proposals judged on later items (I-028).
- **Timeout auto-send** is a counter-pattern for us: value 6 and the merge tiers never treat silence as approval.
- **(a) Pattern:** human edits diffed into lessons → per-scope memory → periodic compaction → promotion of repeated lessons into the default skill, all guarded by CI evals.
- **(b) Lightest adoption:** no service change. In the `core:context-review` prose, count review rounds whose comments change the same file area (the service already counts review rounds by path) and propose one consolidated rule when a pattern repeats across several PRs; per-person preferences stay in people's own agent setups.
- **(c) Values:** serves *protect human attention* (one review = gate + teaching) and *everyone builds* (reps never write knowledge, they just edit). Strains *safe by structure* (unreviewed per-person memory in a database) and *autonomy inside bounds* (silence as approval); we keep both out.
