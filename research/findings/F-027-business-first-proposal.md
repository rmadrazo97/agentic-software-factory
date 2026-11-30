# F-027: Business first proposal — sell the operation vendors don't; price by review slot; prove it in pilots

> **Finding** · **ID:** F-027 · **Status:** v1 decided (decisions 42–46); price numbers and thresholds calibrated in pilots · **Date:** 2026-11-30
> **Question:** Q4, Q11, Q12, Q13 · **Sources:** S-523 to S-543, with S-503 to S-509, S-411 · **Feeds:** [business proposal](../../docs/business/README.md)

## Conclusion
**Vendors now build merge tiers, approval policies and review or fix agents into their own products** [S-530 to S-532]. The gap they leave is an operation that:
- works across vendors
- is owned by the client
- is sized to the client's reviewers

**Small-company demand is mostly for outcomes and for rescuing apps built with AI** [S-536]. AI use at the smallest firms is low [S-534]. Builder.ai shows that every claim must be checkable by the buyer [S-535].

**Agents do well on chores, docs, style and CI, and less well on features, fixes, tests and performance** [S-538]. Results drop on private repos [S-540]. Weak tests inflate success, and a merge in a small repo is not a quality signal [S-537, S-539, S-542].

**Hourly rates are under pressure** [S-523]. Effort-based billing for agents backfired [S-526]. Token margins in the market run 0–10% [S-528].

So the proposal is:
- price by **review slot**
- a fixed monthly fee per app under care
- a paid assessment credited against month one
- model spend on the client's own capped account with no markup
- never price on tokens, hours or unverifiable outcomes

Five pilot hypotheses (H1–H5) carry our own thresholds. The proposal changes if the pilots disagree.

## Decided (2026-11-30)
- **Pricing (42):** review slots, a fixed fee per app, a paid assessment that is credited, and client-held capped model spend. Month to month.
- **Positioning (43):** "run for you, across tools, sized to your reviewers". Rescue is a variant of the assessment.
- **Task types (44):** low-risk first. Features and fixes stay in review until the client's own data agrees. A change with uncovered lines never auto-merges.
- **`mergeTiers` (45):** no vendor-file generation in v1.
- **Calibration (46):** hypotheses H1–H5, each with a revisit date.

Open for the owner: price points, buyer, pilot terms and channel.

## Changelog
- 2026-11-30: closed as v1 decisions (round 6).
- 2026-11-30: first proposal from the business research and one Fable review.
