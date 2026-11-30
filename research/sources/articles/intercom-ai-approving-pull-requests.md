# AI is approving our pull requests: Here's how we made it safe

> **Source record**
> - **ID:** S-069
> - **Author / org:** Kesha Mykhailov and Niamh Young (Intercom engineering)
> - **Type:** article (company engineering blog post)
> - **Date:** 2026-04-21
> - **URL:** https://www.intercom.com/blog/ai-is-approving-our-pull-requests-heres-how-we-made-it-safe
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (charts read only through their surrounding text)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Intercom (hundreds of production deploys a day; 12 minutes from merge to production) reports that over 93% of PRs in its two main codebases are agent-driven and over 19% are **auto-approved by an AI review agent with no human reviewer**. The motivation is explicitly about humans: reviewers cannot keep up with agent output, so queues back up or people start rubber-stamping. Their answer is a strict, decomposed review agent that refuses large PRs, an opt-out that lets any engineer demand a human review, and an unchanged accountability rule: the engineer who ships watches the change in production and owns it. Pilot and rollout data show AI-approved, AI-authored code reverted far less often than human-authored, human-approved code. The post also notes that engineers, managers, designers and PMs all ship.

## Detailed notes
**Context.** Shipping is "our heartbeat": hundreds of production pushes per day by engineers, engineering managers, designers and PMs. Belief: speed is a prerequisite for safety because small batches are easier to catch and roll back. CTO Darragh Curran set a goal to double R&D productivity in 12 months; they report reaching it in nine, with downtime from breaking code changes down 35% while deployments doubled. PR review was one of the biggest remaining bottlenecks.

**The PR review problem.** Humans lack time and capacity to review the volume of AI-generated code ("impedance mismatch"). Two failure modes: queues back up and velocity drops, or humans rubber-stamp. A proper review covers many dimensions no single reviewer covers reliably under time pressure.

**How the review agent works.**
- Review is decomposed into independent sub-agents: quality of the problem description, whether the diff matches stated intent, safety, logical correctness, best practices/anti-patterns, and more.
- It traces execution paths beyond the diff. Example: a one-line copy change flagged because it contradicted a validation mechanism elsewhere.
- Grounded in Intercom-specific guidance written and refined by engineers; engineers rate whether comments were helpful, which sharpens the guidance (flywheel).

**Guardrails and the human role.**
- Approval is never forced: any engineer can request human review on any change, at any time.
- The agent is strict: it will not approve PRs that are too large, complex or broad; it asks for them to be split, which rewards small changes.
- Shipping does not end at merge: the engineer who ships watches it go live, monitors it and is ready to roll back. "The human who ships the code remains accountable for the outcome."
- The target was removing a bottleneck that pushed people toward rubber-stamping, not hitting a metric like ">50% AI-approved".

**Data.** Pilot of 100+ PRs: zero reverts of AI-approved PRs; 6–16× faster time-to-approval at p75. First four weeks of broader rollout: 497 PRs fully autonomous (Claude wrote, AI approval reviewed, approved and shipped). Revert rates, AI-authored vs human-authored: backend 0.53% vs 5.39%; frontend 0.22% vs 2.00%. They do not expect zero reverts to last. Past outages caused by product changes had all been human-reviewed.

**Compliance.** Every AI-approved PR is labelled, logged and queryable (comments, decision, tests, merge). Auditors (Schellman) were engaged early to confirm fit with SOC 2, HIPAA, ISO 27001, ISO 42001, AIUC-1 and others.

**Limits / next.** PR review (human or AI) cannot catch production "unknown unknowns"; most large outages came from infrastructure, unexpected usage or third parties. They are building an agent that diagnoses production issues.

## Key quotes
1. "speed is not the enemy of safety. It's a prerequisite for it." (Intro)
2. "Humans simply don't have the time or mental capacity to properly review the volume of AI-generated code we're now producing." (The PR review problem)
3. "Automated approval is also never forced. Any engineer can request a human review on any change, at any time." (How our PR review Agent works)
4. "Our Agent is strict. It won't approve large PRs." (Not just faster; safer)
5. "Human review is not a guarantee of safety. It never was." (The data)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1 / vision: humans approve changes; "human gate" before merge | Intercom auto-approves 19%+ of PRs with no human reviewer, with opt-out, size limits, audit logs, and the shipping engineer accountable post-merge | ⚠️ differs: a credible counter-model where the human gate moves from pre-merge review to accountable post-merge ownership for small changes |
| F-001 principle 11: protect human attention; small PRs | The review agent enforces small PRs and exists to protect reviewers from rubber-stamping | ✅ confirmed |
| F-001 principle 8: plan-stripped adversarial review | Not addressed; review is decomposed into specialist sub-agents | New detail |

## Relevance to our framework
- **Human hours:** shows how the reviewer bottleneck is handled at scale without burning engineers out. Pattern: *risk-tiered approval* where small, well-scoped agent PRs get AI approval, larger ones need humans, and any human can force human review.
- **Autonomous dev:** "fully autonomous" PRs (agent writes, agent approves, ships) are already live at Intercom; our factory needs an explicit policy for which change classes may skip human review, plus audit labels.
- **Accountability pattern:** a named human owns every shipped change even when AI approved it; they watch the deploy. For overnight autonomous runs, we need an equivalent on-call owner.
- **Governance:** label/log every AI approval for auditors; engage auditors early. Relevant to enterprise clients with SOC 2/ISO.
- **AMS:** confirms that PR review cannot catch production issues; pair the review agent with a production-diagnosis agent.
