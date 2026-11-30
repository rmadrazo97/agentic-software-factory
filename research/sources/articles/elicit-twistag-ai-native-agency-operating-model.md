# How we run an AI-native agency

> **Source record**
> - **ID:** S-187
> - **Author / org:** Fred Sarmento (Founder & CEO, Twistag, a boutique AI and product-engineering consultancy in Lisbon, operating since 2016); Claude is credited as co-author on the page
> - **Type:** article (agency blog, "Thinking")
> - **Date:** 2026-08-13 (the body says "Last updated: July 2026")
> - **URL:** https://www.twistag.com/thinking/how-we-run-an-ai-native-agency
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account of an agency's operating model "behind the claim" of being AI-native, as of mid-2026. On the intake side, a **proposal skill** turns a **discovery-call transcript plus a scope note** into a first-draft proposal that a senior consultant edits in about 30 minutes (vs about 3 hours to write); every meeting is transcribed and summarised; PMs have AI draft **feature specs from acceptance criteria**, then edit them. Sales conversations, delivery leadership, senior engineering and client relationships stay human: "automate everything that is repetitive knowledge work with an editable output". Estimation is now an AI first cut from the spec and historical data, overridden by a senior engineer for engagement-specific risks and reviewed weekly; pricing moved from T&M to fixed scope, with T&M kept only for open-ended discovery. It is a self-description by the CEO (and partly marketing), with internal figures that are not independently verifiable.

## Detailed notes
**Thesis.** AI-native is an operating model (how work is scoped, staffed, estimated, priced, reviewed), not a tool choice; the post attributes "70% AI-generated delivery" to that layer and offers itself as a template for other agencies.

**Automated internal ops.**
- *Proposal generation:* proposal skill: discovery-call transcript + scope note → first draft in the firm's brand shape; senior consultant edits (30 min vs 3 h).
- *Meeting synthesis:* all internal and external meetings transcribed and summarised; action items surface automatically; a two-minute review catches what matters.
- *Spec drafting:* PMs use AI to draft feature specs from acceptance criteria; AI drafts, human edits.
- *Code review:* four layers (author self-check, reviewer agents, senior review, integration tests); the reviewer-agent layer saves the most time.
- *Delivery reporting:* client status reports drafted from sprint telemetry and merged PRs; delivery lead edits and sends.

**Deliberately not automated.** Sales conversations ("The prospect wants a person"), delivery leadership, senior engineering (architecture, hard tradeoffs, incidents), client relationship management, hiring interviews. Advice: do not start by automating the client-facing surface; the payoff is in internal ops.

**Team shape (end-2025 vs mid-2026, per the post).** Seniors roughly flat; mid-level down about a third; internal ops down by half; delivery leads slightly up, with "less spec-writing, more client-facing"; juniors hired into apprenticeship pairings, not typing roles; a small new design-engineer role.

**Estimation.** Early 2026: AI estimates from a spec in minutes, used directly; some engagements ran about 20% over. Mid-2026: AI estimate is the first cut from the spec and historical delivery data; a senior engineer overrides it for risks not in the data (integrations, data quality, team familiarity); weekly re-estimation so drift is visible within a week. Most estimates within 10% (self-reported). Weak spot: architecturally novel work.

**Pricing.** T&M (2024) → mostly fixed scope (2025) → outcome-based on a subset (2026, only where the metric is clean and attributable). T&M remains only for open-ended discovery "where the scope genuinely cannot be nailed down". Some clients read AI-speed fixed quotes as cheap and worry about corners being cut.

## Key quotes
1. "AI-native is an operating model, not a tool selection." (Summary box)
2. "Product managers use AI to draft feature specs from acceptance criteria." (Automated internal ops)
3. "The pattern: automate everything that is repetitive knowledge work with an editable output. Do not automate anything that trades on trust or judgement." (Automated internal ops)
4. "The prospect wants a person. AI helps prep, but the conversation is human." (Not automated)
5. "The estimate ships accurate to within 10% on most engagements." (Estimation, self-reported)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
- **(a) Classifying requests:** the post classifies *engagements* by how well scope can be pinned down: fixed scope when it can, T&M "open-ended discovery" when it cannot. For us that is a class above "large": requests whose scope is not yet knowable get a discovery engagement, not a spec.
- **(b) How much to ask:** the human conversation (discovery call) stays human; AI's job is to turn its **transcript** into drafts. So for client work, our intake skill should accept a call transcript or meeting summary as input and ask only what the transcript leaves open.
- **(c) Spec format and approval:** acceptance criteria come first and the spec is drafted *from* them, then edited by a PM: AC-first matches our validation-contract direction (F-007). The spec also feeds the estimate (AI first cut + senior override), which is a natural point for the client approval gate. Weekly re-estimation is a drift check.
- **(d) Skills and markdown:** the "proposal skill" is exactly our packaging model: transcript + scope note in, editable markdown draft out, human edits. We could ship `proposal`, `meeting-synthesis` and `spec-from-ac` skills with the same "AI drafts, human edits" contract, and keep anything that "trades on trust or judgement" (client conversations, final scope sign-off) human.
