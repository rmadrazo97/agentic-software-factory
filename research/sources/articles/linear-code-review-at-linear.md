# Code review at Linear ("How teams build", edition 02)

> **Source record**
> - **ID:** S-090
> - **Author / org:** Tim Qi, Lukas Eipert, Maciek Pękala and Dima Zaytsev (Linear)
> - **Type:** article (first-hand engineering report with internal data)
> - **Date:** 2026 (page says "Edition 02 ... (2026)"; its latest data covers September to November 2026, so published in or after November 2026; exact date not shown)
> - **URL:** https://linear.app/data/code-review (read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (charts were read as their data tables)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Linear describes how its own engineering team changed code review once agents started writing most of the code. With merged PRs up 153% (Jan to Oct 2026) while human authors grew only 22%, and PRs getting bigger, the old "two humans on every change" rule began eating the speed gained from agents. Linear moved to **agent review first, then author self-approval by default**, with a second human review required automatically for sensitive areas (auth, infra, deploy config) and chosen by judgment for complex, pattern-breaking or UX-visible changes. By October 2026, 53% of merged PRs had no second human reviewer, review requests per author fell, and merged PRs per author doubled. The article also shows that new hires, designers and product people get second reviews much more often, and argues the future of review is about whether a change *should* exist, which today's review agents cannot judge without decision context.

## Detailed notes

### The old way (human review by default)
- Every change needed two humans: the responsible engineer and a reviewer. The authors date the step change in AI coding to the late-2025 frontier model releases.
- Volume: merged PRs went from 2,111 (Jan 2026) to 5,341 (Oct 2026), +153%; human authors went from 58 to 71 (+22%); merged PRs per human author from 36 to 72 a month.
- Pressure: review requests per author rose 38% Jan to Jun; median PR size went from 47 to 108 changed lines (Jan to Jul 2026; 90th percentile 442 to 763).
- Role shift: "the role of the author began to look increasingly like that of a reviewer". The author now reviews agent-written code, and a second human reviews the same change again; both often use agents to help. Automated review was only a first pass.

### The new way (human review where it matters)
- Every PR is reviewed by an agent first; after addressing feedback, the author may **self-approve and merge** if confident. A second human review is optional, not default.
- Turning point in July 2026: author-only merges went from about 2.5% (Jan to Jun, mostly exceptional fixes) to 14% in July, 22% Aug, 37% Sep, **53% in Oct**. Review requests per author fell from 85 (Jun) to 54 (Oct).
- Often self-approved: routine bug fixes; behavior-preserving refactors and performance work; changes behind feature flags.
- More likely to get a second human: unusually complex implementations, departures from established patterns, core components; UX-visible changes needing product judgment.
- Hard safeguard: second human review is **mandatory and automatically enforced** for authentication, infrastructure and deployment configuration.
- Who gets reviewed (Sep to Nov 2026): 79% of PRs from people in their first three months got a second human review vs. about 46% for people with 2+ years; by role, engineers 46%, eng leadership 66%, designers 65%, product and other roles 74%. Designers and product people do author PRs (525 and 61 merged PRs respectively in the sample).

### How they build to make this safe
- **Fast feedback and reversibility:** fast CI, frequent deploys, small PRs, easy rollback; Loops investigate production errors (search code + telemetry) before an engineer steps in; feature flags with internal, then beta, then broad rollout.
- **Working code informs decisions:** engineers build several alternatives and compare; PRs closed without merging grew almost 5x over the year (251 in Oct 2025 to 1,182 in Oct 2026).
- **Agents show their work:** agents must test changes and attach evidence to a draft PR (before/after screenshots, videos, benchmarks, annotated screenshots).

### Future of review
- Expect manual review to decline as models and review agents improve. Current review agents lack the decision context (e.g., a feature the team repeatedly decided against) so they check *whether code works*, not *whether it should exist*. Review should move "to a higher altitude": product-level judgment rather than implementation.

## Key quotes
1. "Our code review process was designed for a world in which humans wrote the code." (opening)
2. "we optimize for one thing above all else, the judicious use of human attention." (intro)
3. "Today, every PR is reviewed by an agent first. Once the author has addressed the feedback, they can self-approve and merge if they're confident in the changes." (The new way)
4. "For changes to sensitive areas such as authentication, infrastructure, and deployment configuration, a second human reviewer is mandatory, and the requirement is enforced automatically before a PR can be merged." (The new way)
5. "They can assess whether the code works as intended, but lack the context to question whether the feature should exist in the first place." (The future of review)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 3: model review stays advisory, never a hard merge gate | Linear uses agent review as a mandatory first pass but the merge decision stays with the human author; hard gates are path-based (sensitive areas require a second human) | ✅ consistent (agent review advisory; enforced gates are rule-based) |

## Relevance to our framework
- **Human working hours:** first-hand evidence that when agents write the code, the human author becomes the reviewer, and that non-engineers (design, product) ship PRs but receive more human review. Our framework should route review intensity by **risk path + author experience/role**, not one fixed rule.
- **Autonomous development:** a concrete, data-backed review policy: agent review first; self-approval allowed; automatically enforced second human for sensitive paths. This is a usable default for the "human approval cadence" of autonomous output.
- **Autonomous maintenance:** Loops investigating production errors before an engineer steps in is an AMS front line that hands humans a diagnosis, not a blank page.
- **Critique/risk signal:** review load per author rose sharply before the policy change; the authors note practices "may prove brittle". Junior engineers' higher review share hints at a development path (more human review early), relevant to the junior-development concern in Q9.
