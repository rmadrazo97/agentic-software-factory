# AI coding in 2026 (LANARS: what changed in software this year)

> **Source record**
> - **ID:** S-456
> - **Author / org:** Arslan Tailiiev, LANARS (software consultancy in Fornebu/Oslo, Norway, working with SMBs and startups since about 2018)
> - **Type:** article (consultancy blog, "Tech insights")
> - **Date:** 2026-05-13
> - **URL:** https://lanars.com/blog/ai-coding-2026
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account from a small software consultancy of how agentic coding changed its staffing. LANARS stopped hiring juniors for 2026, stopped hiring by discipline (backend, frontend, mobile, DevOps), made Claude Code mandatory for every engineer, and now staffs projects with small senior teams: "six people on a project is plenty", and a three-person team took a hardware-plus-software startup from concept to farm pilots in six months. The stated reason: engineering capacity is no longer the constraint, judgement is, and the gating skill (architectural literacy: directing, reviewing and refusing agent output) takes about a decade to build. It is a self-promotional post with unaudited, anecdotal numbers, but it is one of the few public descriptions of a small dev shop's team shape after agents.

## Detailed notes
**Premise.** In 2026 the bottleneck moved: engineering capacity is cheap enough that scope is no longer the constraint; judgement is.

**Shift 1: coding agents became teammates.** Engineers specify intent, review diffs and orchestrate parallel sessions; some run three or four Claude Code sessions in separate worktrees at once (a feature, tests for last week's work, a flaky CI run, dependency upgrades). Output is still human-reviewed; generation is not. Claude Code became the engineering standard at the start of 2026, mandatory, with no opt-out.

**Shift 2: small senior teams ship like big ones.** Through 2024–2025 the firm hired by discipline; in 2026 the cost of stepping outside a discipline collapsed, so the hiring question became whether an engineer can reason about architecture well enough to direct an agent across the stack. Six people per project is plenty when each can direct several agents; founders who worked with them report output like teams two or three times the size. **No junior hiring in 2026**, deliberately: the gating skill is architectural literacy, built over about a decade, not in a first year of CRUD endpoints.

**Shift 3: AI is expected inside the product.** Customers now expect AI features in what they commission.

**Case studies (self-reported).**
- *Lomundal (SMB, renovation inspections):* Claude wrote estimation rules from six historical report/estimate pairs; the rules run in a Make.com workflow; a 2–3 hour estimator task became about 30 minutes of review; fewer than 50 estimates processed so far.
- *SelectAI (aquaculture startup):* concept to working hardware, validated software, annotation pipeline and farm pilots in six months with **three people**; the author estimates the 2024 equivalent at 18 months with twice the team. The author sits on SelectAI's board.
- SMB engagements: operation-time reductions of 5–10x and 1–3 month payback, offered as "a sighting frame, not a quote". MVPs in 3–8 weeks vs 3–6 months before.

**Operating risks.** Observability matters more because unseen problems also ship faster; on-call shifts from "fix it" to "judge it" (read the failure, diff, trace and model reasoning, then decide what to roll back); make provider and model configuration values, not code, because model pricing gaps are now a margin issue. A 90-day plan for SMBs closes the post.

## Key quotes
1. "We do not hire juniors in 2026, at least not yet, and that is a deliberate choice." (Shift 2 / architecture)
2. "Six people on a project is plenty, when each of those six can credibly direct multiple agents" (Shift 2)
3. "The output is still reviewed by a human. The generation is not." (Shift 1)
4. "Claude Code is mandatory." (Shift 1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Twistag: seniors flat, mid-level down about a third, juniors hired only into apprenticeship pairings (S-187) | LANARS goes further: no junior hiring at all in 2026, hiring for architectural literacy across the stack | ✅ consistent direction; differs on juniors |
| Cognition: pods of 2–3 engineers with agent swarms (S-013) | A three-person team delivered a six-month startup build; six per project is the stated ceiling | ✅ consistent with small pods |
| Model and provider are configuration, not code (ADR-0002, value 3) | Recommends exactly this, as a margin issue | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** **senior-only small teams** (3 to 6 per project) where each engineer directs several parallel agent sessions and all output is human-reviewed; hiring by judgement across the stack, not by discipline; on-call as judging rather than fixing.
- **(b) Lightest adoption:** make the first hires reviewers who can judge any change in a client's stack (they fill the `Ship` level and the second-reviewer slot in F-003/F-005), not discipline specialists or juniors. Put juniors, if any, in the `Build` level with a senior merge, which is Twistag's apprenticeship pairing (S-187) inside our existing levels. For Q16, write the operator on-call runbook as "judge and roll back", since `sre` already proposes fixes.
- **(c) Values:** serves *protect human attention* and *safe by structure* (human review stays; agents never merge). Strains *everyone builds* if "no juniors" hardens into a rule that only seniors contribute; our levels already let juniors build safely, so the factory should not copy the hiring freeze into its design.
