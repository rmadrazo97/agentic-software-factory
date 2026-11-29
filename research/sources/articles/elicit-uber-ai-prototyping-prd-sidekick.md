# AI Prototyping Is Changing How We Build Products at Uber

> **Source record**
> - **ID:** S-185
> - **Author / org:** Aayush Agrawal and Akanksha Sharma, Product Managers, Uber (Uber Blog)
> - **Type:** article (company engineering/product blog)
> - **Date:** 2026-04-15
> - **URL:** https://www.uber.com/en-US/blog/ai-prototyping/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: article text read through a fetch tool (direct download returned an empty shell); the pitfalls-and-guardrails table is an image, so only its alt-text summary was available
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Two Uber PMs report a year of organic adoption of AI prototyping (Lovable, Figma Make, Claude Code, Cursor) across the product org and beyond. Their headline is that **prototyping did not kill the PRD, it became its sidekick**: a prototype shows *what* an idea looks like, a PRD records *why* the direction was chosen, the tradeoffs and constraints, and remains what legal, ops and policy reviewers align on. The new sequence is problem framing → early prototypes → a sharper PRD → final designs. Most useful for us: an explicit **prototype-first vs PRD-first decision list** keyed to ambiguity, risk, maturity and dependencies, and a list of prototype pitfalls with guardrails.

## Detailed notes
**Anecdote in the title.** A Merchant-team PM: two hours of prototyping unblocked four weeks of discussion (anecdotal).

**Why it matters at Uber.** Global products with local variation; prototypes help show local flows.

**What they mean by AI prototyping.** Clickable, interactive flows built early, often before the PRD is fully formed, with general AI tools. Adoption spread without a mandate; later deliberately opened beyond PMs and designers (engineers building dashboards; EMEA sales building an opportunity tracker).

**Three patterns.**
1. Greater exploration: a Business Platform PM explored six distinct concepts for one problem in about 20 minutes.
2. Faster alignment: stakeholders react to something concrete.
3. Unblocked execution: a prototype made it easier to separate MVP from post-MVP, so engineering could start sooner.

**Prototyping didn't kill the PRD.** Prototypes are experiential artifacts (what, how) and not a record of why, tradeoffs or constraints. The PRD carries that rationale and is still needed for final decisions, especially for cross-functional reviewers. Without a PRD a prototype can drift from the intended problem; without a prototype a PRD can stay abstract.

**Prototype-first vs PRD-first** (the article's lists, condensed):
- *Prototype-first if:* the problem area is ambiguous or unfamiliar; fast stakeholder alignment is needed; several directions must be explored; user-flow complexity is high; leadership buy-in is needed; the product is internal-facing or low-stakes; the goal is early vision.
- *PRD-first if:* mobile-first (tools underperform there today); the problem is strategic rather than UI-heavy; the product is mature and changes ripple; the domain is high-risk, compliance-sensitive or safety-critical; dependencies are complex (legal, infra, data); the change modifies an existing feature with clear constraints; the product is external-facing with high fidelity expectations.

**Pitfalls** (from the table image's alt text): prototype seduction, skipping the "why", anchoring bias, poor collaboration, and the misconception that prototyping is free. **Guardrails:** label prototypes as representations, attach problem statements, run problem-framing workshops, pair prototypes with feedback documents, timebox iteration.

**Open questions they list.** The evolving role of the PRD; using AI to gather insights faster; moving from prototype to production without treating exploratory work as shippable.

**Evidence quality.** Nearly 40% of submissions to Uber's global tech hackathon used a prototyping tool; the rest is qualitative PM feedback.

## Key quotes
1. "Prototyping Didn't Kill the PRD, It Became Its Sidekick" (section heading)
2. "If prototypes help teams experience the future, PRDs help teams align on it." (PRD section)
3. "A prototype without a PRD can drift away from the problem the team intends to solve." (PRD section)
4. "The domain is high-risk, compliance-sensitive, or safety-critical" (PRD-first list)
5. "having a prototype made it much easier to distinguish MVP from post-MVP" (Unblocked Execution, quoting a PM)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-071 (Chase): "PRDs are dead" as a process; an intent document must accompany a prototype | Uber agrees the prototype needs a companion "why" document, but frames the PRD as still essential rather than dead | ⚠️ differs in emphasis, agrees on the companion document |

## Relevance to our framework
- **(a) Classifying requests:** the prototype-first / PRD-first lists are a usable intake rubric. Ambiguity, flow complexity and internal/low-stakes push toward "show, then specify"; maturity, ripple effects, compliance and complex dependencies push toward "specify first". These are the same risk signals F-003 uses for approval tiers, so one classification can drive both how we elicit and how we approve.
- **(b) How much to ask:** for ambiguous requests, a cheap throwaway prototype can replace many questions ("two hours unblocked four weeks"); for high-risk ones, ask in writing first.
- **(c) Spec format and approval:** keep a short PRD-like **why document** (problem statement, tradeoffs, constraints, MVP vs post-MVP) as the approved artifact, with the prototype linked as evidence, never as the spec itself. Label prototypes as non-shippable to avoid "prototype seduction".
- **(d) Skills and markdown:** a `prototype` skill that builds a throwaway, labelled preview and then writes back a `why.md` / MVP-scope section into the spec; the decision lists can live verbatim (paraphrased) in the classifier skill's markdown.
