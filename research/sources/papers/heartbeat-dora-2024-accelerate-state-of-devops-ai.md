# Accelerate State of DevOps Report 2024 (DORA): AI adoption, rework rate and the two-factor view of delivery performance

> **Source record**
> - **ID:** S-431
> - **Author / org:** DORA (Google Cloud); lead investigator Derek DeBellis, with the DORA research team
> - **Type:** paper (annual survey research report, v. 2024.3)
> - **Date:** 2024 (version 2024.3 read; the publication month is not printed in the text we read); dora.dev page "Last updated: April 13, 2026"
> - **URL:** https://dora.dev/research/2024/dora-report/ (PDF read from the site's open repository: https://github.com/dora-team/dora.dev, `hugo/content/research/2024/dora-report/2024-dora-accelerate-state-of-devops-report.pdf`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the executive summary, the software delivery performance chapter (five metrics, rework rate) and the AI chapters ("Exploring the downstream impact of AI") read in full; other chapters (platform engineering, leadership, cloud) skimmed via the key findings only
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (the report states it is licensed CC BY-NC-SA 4.0; notes and short quotes kept anyway)

## Summary
In its tenth report (nearly 3,000 professionals surveyed in 2024; roughly 39,000 over the decade), DORA found that AI adoption improves individual flow, productivity and job satisfaction, and process measures (documentation quality, code quality, review and approval speed), **yet is associated with worse software delivery**: for every 25% increase in AI adoption, an estimated **1.5% drop in delivery throughput and 7.2% drop in delivery stability**. DORA's leading hypothesis is that AI makes changes bigger, breaking the "small batches" principle. The same report introduced **rework rate** (share of deployments that were unplanned fixes for user-facing bugs) and showed that it and change failure rate form one "stability" factor, separate from a "throughput" factor. This is the origin of the five-metric DORA set that S-252 already records.

## Detailed notes

### Software delivery performance: five metrics, two factors (pp. 11–12)
- Change failure rate was long an outlier among the four keys. DORA's hypothesis: CFR is a proxy for the rework a team must do. In 2024 it added a question on **rework rate**: of the deployments in the last six months, how many were unplanned and done to fix a user-facing bug.
- Rework rate and CFR together form a reliable **stability** factor; change lead time, deployment frequency and failed deployment recovery time form a **throughput** factor. More than half the teams show differences between their throughput and stability, so the two are reported separately.

### AI and individuals (pp. ~30–33)
- A 25% increase in an individual's AI adoption is associated with: flow +2.6%, job satisfaction +2.2%, productivity +2.1%, burnout −0.6%, toil +0.4% (not meaningful), and **time doing valuable work −2.6%** (a surprise DORA explores: AI may speed up valuable work, so less time is spent on it, while toil is not helped).
- Trust: 39.2% reported little or no trust in AI-generated code; 75.9% rely at least in part on AI in one or more daily responsibilities.

### AI and process measures (pp. 36–38)
- A 25% increase in AI adoption is associated with documentation quality +7.5%, code quality +3.4%, code review speed +3.1%, approval speed +1.3%, code complexity −1.8%, tech debt −0.8% (89% uncertainty intervals).
- DORA notes faster reviews and approvals may reflect over-reliance on AI or too much trust in AI-generated code, not better reviews.

### AI and delivery (pp. 39–40)
- "AI is hurting delivery performance": throughput −1.5% and stability −7.2% per 25% increase in adoption.
- Historically, better documentation, code quality, review speed and lower complexity improve delivery, so this pattern surprised the authors.
- Hypothesis: AI lets people produce much more code in the same time, so changelists likely grow; DORA has consistently found larger changes slower and more prone to instability. Improving the development process does not automatically improve delivery without the basics: **small batch sizes and robust testing**.
- Products do not yet appear to benefit; organizational and team performance show small positive associations.

## Key quotes
1. "We have a longstanding hypothesis that the change failure rate metric works as a proxy for the amount of rework a team is asked to do." (p. 11)
2. "an estimated 1.5% reduction for every 25% increase in AI adoption" (p. 40, on throughput)
3. "The negative impact on delivery stability is larger (an estimated 7.2% reduction for every 25% increase in AI adoption)." (p. 40)
4. "it is possible, even likely, that changelists are growing in size." (p. 40)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-252 notes: "revert rate is not a DORA metric, the closest are change fail rate and deployment rework rate" | Rework rate was added in 2024 as a survey question about unplanned, bug-driven deployments; it forms the stability factor with CFR | ✅ confirmed, and dated (2024) |
| F-003: review capacity is the binding constraint | DORA sees faster reviews with AI but worse stability; it warns faster approval may mean over-trust | ⚠️ nuance: speed of review is not a quality signal on its own |
| F-006: small, tiered changes; auto-merge only for small diffs | Batch size is DORA's main explanation for AI's stability hit | ✅ supports keeping change size in the heartbeat |

## Relevance to our framework
- **(a) Pattern:** report **throughput and stability as two separate numbers** each week, and add **change size** next to them because size is the mechanism that links AI to instability.
- **(b) Lightest adoption, computed from what the factory has:**
  - *Stability:* **change fail rate** = production releases followed by a rollback or revert ÷ production releases, from the signals release step (which already comments "rolled back" and reopens the item on revert or redeploy of an older version) and forge reverts. **Rework rate** = merged factory PRs whose work item was raised by an `alert` or `bug`-type trigger ÷ all merged PRs, from the run log's `factory.trigger` field joined on the `Refs:` key.
  - *Size:* median changed lines per merged PR from the forge API; the same field the routing ladder (F-006) already reads.
  - Per app, never blended (DORA's rule, also in S-252).
- **(c) Values:** serves *Borrow proven parts* (DORA definitions, not our own) and *Safe by structure* (stability is shown next to speed, so speed cannot be sold alone). Tension with *Thin*: none if computed from existing events; we add no store.
- **Gap to note:** DORA measures by survey; a factory computes from events, so our numbers are not directly comparable to DORA's survey distributions and the heartbeat should not claim "elite" bands.
