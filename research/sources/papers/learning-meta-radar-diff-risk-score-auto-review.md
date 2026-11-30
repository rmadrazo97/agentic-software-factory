# Automating Low-Risk Code Review at Meta: RADAR, Risk Calibration, and Review Efficiency (+ "Diff Risk Score: AI-driven risk-aware software development")

> **Source record**
> - **ID:** S-136
> - **Author / org:** Chris Adams, Peter Rigby, Nachiappan Nagappan, Audris Mockus and 27 other co-authors (Meta); companion blog post by Meta Engineering
> - **Type:** paper (arXiv preprint) + article (company engineering blog)
> - **Date:** paper v1 submitted 2026-05-28, v2 2026-06-12; blog 2025-08-06
> - **URL:** https://arxiv.org/abs/2605.30208 (HTML v2 read: https://arxiv.org/html/2605.30208) + https://engineering.fb.com/2025/08/06/developer-tools/diff-risk-score-drs-ai-risk-aware-software-development-meta/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (figures read through captions; the arXiv HTML header also shows a DOI 10.1145/3643774 and "PACMSE Volume 1 ASE", which I did not verify)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (paper licensed CC BY-SA 4.0; blog copyrighted)

## Summary
The most complete public description of a production system that **decides which code changes need a human and lands the rest without one**. At Meta, lines per human-landed diff rose 105.9% year over year and diffs per developer 51%, with agentic AI credited for over 80% of that growth, while the share of diffs reviewed within 24 hours fell. RADAR (Risk Aware Diff Auto Review) is a layered funnel: eligibility by authorship and source, static policy gates, the **Diff Risk Score** (an ML model, a fine-tuned Llama per the blog, predicting the chance a diff causes a production incident), an LLM review agent that must classify every change as "safe" with confidence ≥8/10, and deterministic validation. Any failure routes to human review. It reviewed 535K+ diffs and landed 331K+, up to 25K/day; RADAR-reviewed diffs have **one third the revert rate and one fiftieth the production-incident rate** of non-RADAR diffs (observational, not causal). Thresholds are per organization and per automation source, and agent sources **earn wider thresholds and higher daily caps from a 60-day clean track record**.

## Detailed notes
**Diff Risk Score (DRS) (paper §2.3 and blog).** Predicts the probability that a diff causes a production incident (SEV/PI). Optimized for high recall at a given flag rate (example: flag 10% of diffs to catch 60% of PI-causing changes). Thresholds are expressed as percentiles: PX means only the lowest-risk X% qualify (P5 = safest 5%). Origin: letting low-risk diffs land during code freezes; the blog reports 10,000+ diffs landed during a 2024 freeze-period partner event with minimal production impact. It now powers ~20 risk-aware features (the blog said 19): accept-to-ship, cherry-pick risk for mobile releases, refactoring prioritization, build/test selection, reviewer recommendation for high-risk diffs. Blog roadmap: extend to config-change risk; have agents *generate risk-mitigating changes*; add natural-language explanations so engineers can mitigate risk "or give the model feedback to improve accuracy", creating a learning loop.

**Automated Code Review (ACR) / RADAR Review Agent (§2.4).** LLM agent that classifies each change in a diff against predefined signals.
- *Safe signals:* behavior-preserving refactoring, dead-code removal, defensive additions, logging, formatting, docs/comments, import hygiene, test additions, static resources.
- *Risk signals:* review-effort score ≥4, substantial structural changes, identified bugs/logic errors, performance risks, security issues (secrets, SQL injection, auth bypass).
- *Auto-accept rule:* confidence **≥8/10** and **every** change in a safe category; any risk signal disqualifies. Its value over static checks: it can approve large-but-trivial refactors that heuristics would flag, and catch subtle logic changes heuristics miss.

**Eligibility model (§2.7), the core design.**
- First split by authorship: human vs. bot; bots split by source.
- *Deterministic codemods:* **Blanket AutoAccept**; the transformation is vetted once at codemod level, so per-diff AI review is skipped.
- *AI-generated codemods:* **Conditional AutoAccept**; every diff goes through DRS + ACR because output varies.
- *RACER runbooks* (Meta's agent that generates diffs from pre-configured prompt "runbooks"; ~3,000 diffs/week, 59% landing without human revisions): per-runbook eligibility on four criteria: (1) **risk history over a 60-day lookback**: zero PIs, low revert rate, low human rejection rate, and a minimum number of landed diffs for statistical confidence; (2) **per-runbook daily landing caps**, conservative by default, raised for proven runbooks (up to 2,000/day); (3) **per-runbook DRS threshold**: allowlisted runbooks P50, others P20; (4) **denylist** for runbooks that caused incidents or touch sensitive areas, plus name keywords like "test". Two runbooks with identical transformations can be treated differently because of their track records.
- *Human-authored diffs:* author eligibility (role/experience, on-call ownership; e.g. SWE job family or >10 diffs in the past year; interns need ≥60 days tenure), scope exclusions (open source, SOX-scoped code, code requiring additional reviews), diff state (not WIP/RFC/previously rejected, latest version, CI in allowed state), content blocklists (phrases, file prefixes/suffixes).
- *Per-organization config* (`OrgRADARPolicyConfig`): DRS thresholds, whether deferred review is enabled, which sources are permitted.

**Pipelines.**
- *Bots (ACE, "AI Commit Eligibility", §2.8):* three layers must all pass: static heuristics (onboarded source, no open source / SOX / extra-review code), DRS threshold, review agent. Operational limits on landing windows and per-runbook daily caps (10 to 2,000). Approved diffs **land after a configurable delay during which a human can still reject**. Feedback loops monitor the funnel and tune thresholds. Failure at any stage routes to human review.
- *Humans (§2.9), two steps:* **RADAR Verification** (eligibility + content checks + review agent + DRS, default P5) lets the author ship now with a **deferred post-land human review**; **RADAR Approval** applies stricter criteria to waive even the deferred review. The author can always choose to wait for a human instead.
- Operational controls allow pausing automation for any use case that triggers a safety incident; rollout is incremental.

**Results (§4).**
- RQ1 feasibility: 535,290 diffs reviewed, 331,720 landed, peak 25K/day. Revert rate 1/3 and PI rate 1/50 of non-RADAR diffs (Fisher's exact test); all PIs were reviewed by experts and none judged as something a human reviewer would have caught.
- RQ2 calibration: relaxing the DRS threshold **from P25 to P50** raised the approve rate to 60.31% (verification pass rate 26.31%) with safety outcomes unchanged at the reported ratios. Authors: conservative thresholds can be **relaxed incrementally as operational confidence grows**, and risk is not linear in threshold.
- RQ3 impact (difference-in-differences, observational): median time to close reduced "by over 330%" and median review wall time by 35% vs. human-reviewed diffs.
- Discussion notes a knowledge-transfer trade-off (fewer humans reading code) that is "currently favorable" because RADAR diffs differ from typical human-reviewed ones, but may shift as coverage grows.

**Threats to validity (§6).** Meta-specific monorepo, tooling and test coverage; low-to-medium complexity diffs only; no diff-level data released; PI and revert rates are proxies; non-random assignment, so confounding is possible; the AI vs. human authorship boundary is blurry.

## Key quotes
1. "a workflow that relies on humans reading most diffs does not scale" (§1)
2. "For a diff to be auto-accepted, ACR requires a confidence score of at least 8 out of 10, with all changes classified into safe categories." (§2.4)
3. "two RACER runbooks may have identical code transformations, but if one has a history of reverts, it will be blocked while the other proceeds." (§2.7.2)
4. "initial conservative thresholds can be relaxed incrementally as operational confidence grows" (§5.5, Calibration)
5. "This represents a shift from using risk models for information, alerting reviewers to risky diffs, to using them for action" (§5.2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: the binding constraint is human review capacity, not agent capacity | Code volume up sharply from agentic AI while diffs reviewed within 24h fall; thousands of pending reviews in some groups | ✅ confirmed |
| F-003 / I-011: risk-tiered approvals; AI may approve the lowest tier; sensitive paths need humans | Exactly this at scale: risk percentile + LLM safe-signal check auto-land low-risk diffs; SOX, open-source and extra-review paths are excluded | ✅ confirmed |
| F-003: Intercom AI-approved PRs revert less than human ones (S-069) | Independent second data point: RADAR diffs revert at 1/3 the rate of non-RADAR diffs (selection effects acknowledged) | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** adopt RADAR's funnel almost directly: (1) hard policy exclusions (regulated paths, open source, code-owner-required areas); (2) a **risk score expressed as a percentile** so a client sets "auto-land the safest X%"; (3) an LLM reviewer that must place *every* change in an enumerated safe category with high confidence, any risk signal → human; (4) deterministic checks. Add the three review levels RADAR implies: **auto-land after a veto window**, **ship now with deferred post-merge review**, and **full pre-merge review**.
- **(b) Learning criteria:** adopt **per-source trust ramps**: each agent skill/runbook earns a wider threshold and higher daily cap only after a lookback window (60 days at Meta) with zero incidents, low revert and low human-rejection rates and a minimum sample; a denylist for sources that caused incidents. Calibrate by **moving the percentile threshold stepwise** (P25 → P50) while watching revert and incident rates.
- **(c) Sustainable review:** daily caps per source stop any one agent flooding reviewers; the veto delay keeps humans in control without making them act; outcome metrics (revert rate, incident rate, time to close) by lane give the evidence to widen or narrow automation per client.
