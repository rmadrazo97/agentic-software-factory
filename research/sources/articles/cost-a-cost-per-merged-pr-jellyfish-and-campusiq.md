# Cost per merged PR from real teams: "Is 'Tokenmaxxing' Cost Effective? New data from Jellyfish explains" (Jellyfish) + "What We Actually Spend: AI ROI at $29 per Merged PR" (CampusIQ)

> **Source record**
> - **ID:** S-413
> - **Author / org:** Nicholas Arcolano, Head of Research, Jellyfish; Chad Walters, VP of Engineering, CampusIQ
> - **Type:** article (two company blog posts: one cross-company dataset, one single-team report)
> - **Date:** Jellyfish 2026-04-15; CampusIQ updated 2026-10-16
> - **URL:** https://jellyfish.co/blog/is-tokenmaxxing-cost-effective-new-data-from-jellyfish-explains/ · https://campusiq.com/blogs/what-we-actually-spend
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (fetch-tool summaries; every number and quote below checked against the downloaded page text; charts not viewed as images)
> - **Cited in:** —
> - **Agenda:** Q4
> - **Content policy:** notes only (copyrighted)

## Summary
Two rare published **token-cost-per-merged-PR** figures, at opposite ends of scale. **Jellyfish** joined Q1 2026 token usage to merged PRs for ~7,500 of 12,000 developers at 200 companies, pricing tokens at published Claude API rates. Median developer: ~51M tokens and ~$52 a month. Token cost per merged PR rises from **$0.28** in the lowest-usage tier to **$89.32** in the highest, while throughput only rises from ~0.77 to ~2.15 PRs a week: about 10× the tokens per PR (7M vs 69M) for about 2× the output. Its conclusion is that broad, moderate adoption beats "tokenmaxxing". **CampusIQ**, a four-engineer team running a heavy agent pipeline (merge queue, review bots, executor-validator gates), reports **$53,000 of tokens for 1,832 merged PRs = $29 per merged PR** in one telemetry window, with ~79 merged PRs per developer per week. It stresses using the same window for numerator and denominator, and that $29 excludes seats, salaries and the year spent building the system. Both are token-only figures; neither includes human review time.

## Detailed notes

### Jellyfish, "Is 'Tokenmaxxing' Cost Effective?"
- **Dataset.** 12,000 developers across 200 companies, Q1 2026; a subset of ~7,500 developers where token usage can be joined to PR activity. Token costs estimated "using published Claude API pricing"; salary not included.
- **Usage distribution (monthly AI-coding tokens).** Median ~51M tokens; 90th percentile ~380M (more than 7×); a small group of power users drives a disproportionate share.
- **Monthly token cost.** Median ~$52.38; 75th percentile ~$226.58; 90th percentile ~$691.14.
- **Tiers (Q1 2026).** Bottom 20% of spenders used about $3 of tokens in the quarter and merged 11 PRs on average; the top 20% spent $1,822 and merged 23 PRs on average.
- **Cost per merged PR.** From $0.28 in the lowest usage tier to $89.32 in the highest. (My arithmetic on the tier averages, $1,822 ÷ 23 ≈ $79, does not reproduce $89.32 exactly; the post likely uses different cuts.)
- **Throughput.** ~0.77 PRs per week at the lowest usage to ~2.15 at the highest.
- **Tokens per PR.** Median developer ~7M tokens per PR; top decile ~69M: "nearly ten times more tokens for about two times" the throughput.
- **Interpretation.** Tokens behave "like rocket fuel": going faster is possible but needs disproportionately more. Autonomous agents can bring large gains but need infrastructure (sandboxes, orchestration, context engineering); without it teams hit an "agentic barrier" that more tokens can't overcome. Token count is a directional signal, not a full measure of impact.
- **Recommendation.** Don't make token maximisation the goal; prefer consistent, moderate adoption across the organisation; optimise how tokens are used; invest in agent infrastructure.

### CampusIQ, "What We Actually Spend: AI ROI at $29 per Merged PR"
- **Team.** Four engineers (CEO excluded); higher-education software.
- **Numbers.**
  - $53,000 token spend and 1,832 merged PRs in the same telemetry window, giving $29 per merged PR.
  - The Q2 team total was 4,106 merged PRs (verified two ways against GitHub); the author warns against dividing spend by that total because the windows differ.
  - 79.3 merged PRs per developer per week against a floor of 75.
  - Median cycle time 2.4 hours; 88% of work completed in under 24 hours.
- **Peer comparison.** The author's estimate for Linear: ~13 merged PRs per engineer per week ("75 vs. 13").
- **System behind it.** A standing merge queue, a fleet of estimation and review bots, executor-validator quality gates and live telemetry.
- **Exclusions.** Seats, laptops, salaries and the year spent building the system. Not a fully loaded cost.
- **Not stated.** Breakdown by model, tool or task type; cache share; how tokens are budgeted; review time.

## Key quotes
1. Jellyfish: "More tokens means more output, but at a much higher price per unit."
2. Jellyfish: "Broad, moderate adoption delivers far more value than narrow, extreme usage."
3. Jellyfish: tokens "behave less like a linear input and more like rocket fuel."
4. CampusIQ: "It is not $53,000 divided by 4,106."
5. CampusIQ: "Cost only becomes interesting when you can put it next to output."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-019 (Warp): internal factory cost about $80 → $30 per completed PR | CampusIQ reports $29 token cost per merged PR on a heavy pipeline; Jellyfish's top usage tier is ~$89 per merged PR | ✅ same order of magnitude for agent-heavy teams ($30–90 token cost per merged PR) |
| S-029 (Uber): managed-agent outcomes measured as cost per merged PR | Both posts use cost per merged PR; CampusIQ shows the window-matching pitfall | ✅ consistent; adds a counting rule |
| F-003: review capacity, not agent capacity, is the binding constraint | Neither post measures review time; Jellyfish shows rising token cost per PR at high usage, which is diminishing returns on generation | ⚠️ not addressed here; see S-414 |

## Relevance to our framework
- **(a) Pattern:** **token cost per merged PR, counted over one window, by usage tier**. It is under a dollar at the lowest usage tier ($0.28) and $30–90 at agent-heavy use, with steep diminishing returns per extra token. It is a **partial** cost: the human side (review, rework) and the harness are missing.
- **(b) Lightest adoption:** (1) define Q4's unit as `cost per accepted change = (token spend + runner/sandbox/CI spend over window W) ÷ changes merged and not reverted in W`, reported per task class, with review minutes as a separate column (S-414); (2) compute it from data we already keep (proxy log, tracker, git), with no new store; (3) show the tier curve (spend per lane vs merged changes) in the monthly digest, so a client sees where extra tokens stop buying output; (4) use $30–90 per merged change as a **sanity band** for agent-heavy lanes in sales sizing, never as a promise.
- **(c) Values:** serves **8 Protect human attention** (the metric makes the review side visible once paired with S-414) and **9 The client owns it** (computed from the client's own git and bills); **1 Thin by default**: a derived report, no new component.
