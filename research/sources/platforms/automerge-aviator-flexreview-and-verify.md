# Aviator FlexReview (expertise-based reviewer routing, review SLOs, selective approval dismissal) and Aviator Verify (review model)

> **Source record**
> - **ID:** S-132
> - **Author / org:** Aviator (aviator.co)
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs)
> - **URL:** https://docs.aviator.co/flexreview (+ /flexreview/concepts/reviewer-suggestion-and-assignment, /flexreview/reference/expert-scoring-algorithms, /flexreview/concepts/slo-management, /flexreview/concepts/validation-in-flexreview, /flexreview/concepts/read-only-mode, /verify/concepts/review-model; read as `.md` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the seven pages listed (embedded images not inspected; the FlexReview launch blog post and Aviator MergeQueue docs not read)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
FlexReview replaces static CODEOWNERS routing with routing learned from history: it indexes past PRs to give every user an **expertise score per file** (a forgetting-curve over authorship and reviews), tracks each person's decaying **review load**, and picks the *fewest* reviewers that cover the change, choosing an expert when the change is complex and the author is inexperienced, and widening the pool to non-experts when the change is simple and the author is an expert. Teams set **review SLOs** (first response within N business hours) that apply only below a maximum PR size, with automatic reminders and reassignment when missed. **Validation** dismisses only the approvals whose owned files changed, instead of all approvals on every push. Everything starts in **read-only mode**. Aviator **Verify** reframes review around four questions (intent, acceptance criteria, team invariants, recorded decisions), with human and agent decisions credited separately so reviewers spend time on the calls nobody human weighed in on.

## Detailed notes

**Reviewer suggestion and assignment**
- Goals: reduce review response time, reduce number of reviewers per PR, spread knowledge, still satisfy CODEOWNERS if present.
- On enable: read-only mode, index past PR data to compute expertise per author/reviewer per path, capture team memberships, read `CODEOWNERS` or `.aviator/OWNERS`.
- Factors: complexity of the change (per path), domain expertise of author and candidates, current review load, CODEOWNERS (fewest reviewers to satisfy it); availability (timezone/OOO) listed as not yet implemented on this page.
- Rules: high complexity + low author expertise → a high-expertise reviewer; low complexity + high author expertise → widen the pool so non-experts can review, by load, ownership, availability.
- When files span teams, compare "one reviewer for all files" vs. "several reviewers for parts" and pick the better-scoring option. A comment on the PR explains why each reviewer was chosen.
- Unowned paths: PRs touching only unowned files get no reviewer; mixed PRs push unowned files to the owners' reviewers.

**Expert scoring**
- Expertise per user per file from modification history, modeled on the **forgetting curve** (recency plus accumulated knowledge from both authoring and reviewing).
- Review load: each PR interaction adds 1 that decays linearly to 0 over 7 days (0.5 after 3.5 days); a user's load is the sum.
- Expert load-balancing: split users into high- and low-score clusters; among high scorers, assign to balance load.

**SLOs and teams**
- Review SLO = time to **first response**, not to approval; framed as an agreement that incentivizes authors to make reviewable PRs and reviewers to stay on top of them.
- Config per company with team overrides: separate inter-team and intra-team SLOs in hours, plus a **maximum lines changed**; PRs above it are not covered by the SLO ("non-eligible").
- Analytics over 30 days: hits/misses by team, P50/P90/P99 response times, count of non-eligible PRs.
- Team strategies: expertise, round robin, load, on-call rotation (PagerDuty integration exists). Automated actions on "new reviewer assigned" or "no review activity after X hours": Slack to channel, DM the reviewer, reassign.

**Validation (merge gate)**
- A status check that is green when required approvals per ownership are met; can be made required.
- **Selective dismissal:** per approver, diff the last approved commit against the latest for the files they own; dismiss only if those changed. Base-branch merges with no new changes keep approvals. Replaces GitHub's dismiss-all-on-push.
- **Break-glass:** a comment plus approval by a *different* user makes the PR mergeable; the break-glass poster's own approval doesn't count; later code changes invalidate it.

**Read-only mode**
- Default on install: no automatic actions or comments; slash commands and dashboard show suggestions; enable per team to go live (partially read-only across teams).

**Verify review model**
- Problem: with coding agents, the author may not have read every line, and the reasoning lives in a session nobody else sees.
- Four questions: what is the change for (intent, from author and agent); does it do that (acceptance criteria, verdicts and evidence from Verify); does it break standing rules (team invariants catalog); why built this way and who made the call (decisions: question, outcome, reason, who; humans and agents credited separately).
- Reviewer reads intent first, then open decisions and failed verdicts, then settled decisions; evidence and diff as needed; approve or waive with a reason.
- Stated limits: unwritten criteria aren't checked; verdicts can be wrong (a criterion judged by code scan hasn't been run); unrecorded calls don't appear; decisions aren't verified; the diff still matters. Typo, docs and small config changes usually don't justify a run.

## Key quotes
1. "When the code complexity is high and the domain expertise of the author is low, a reviewer with high domain expertise will be chosen." (Reviewer suggestion and assignment)
2. "Review SLO is the suggested time it should take the reviewer to respond to a PR." (SLO management)
3. "Dismissing only the approvals of reviewers whose owned files have changed." (Validation, Selective Dismissal of Approvals)
4. "A risk a person accepted and a risk an agent accepted without anyone weighing in need different amounts of attention." (Verify, Why decisions are the core)
5. "A criterion nobody wrote isn't checked." (Verify, What Verify doesn't establish)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| I-010: review budget as the WIP limit for autonomous lanes | FlexReview measures reviewer load (decaying per-PR count) and response SLOs per team; it balances load but does not cap PR inflow | ⚠️ partial: load is measured and balanced, not used as an admission limit |
| I-004 / F-003: humans should see the decisions an agent made on its own | Verify records decisions with human vs. agent credit so reviewers focus on agent-only calls | ✅ consistent |
| I-006: observe mode before enforcement | Read-only mode is the default on install, enabled per team | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** the *who reviews* decision can be computed from the change's complexity and the author's track record in those files. For an agent author, "author expertise" could be the agent's measured success rate on that path, which turns FlexReview's rule into a confidence signal: low agent track record + complex path → expert human; strong record + simple change → lighter review.
- **(b) Learning criteria:** expertise and load are learned continuously from PR history with no manual labeling (forgetting curve, decaying load). The same machinery can learn per-path risk from where reviewers actually requested changes or where reverts happened.
- **(c) Sustainable review:** minimize reviewers per PR, balance load among experts, set SLOs that only apply under a size cap (so the factory is pushed to produce small PRs), auto-remind/reassign on silence, and dismiss only the approvals whose files changed. Verify's "intent → open decisions → failed verdicts → evidence" reading order is a concrete template for what the factory's review packet should show a human first.
