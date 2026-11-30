# The AI Productivity Paradox Report 2025 (Faros AI) + "The Acceleration Whiplash" (AI Engineering Report Q2 2026)

> **Source record**
> - **ID:** S-434
> - **Author / org:** Faros AI research team (engineering-intelligence vendor; no individual authors named)
> - **Type:** article (vendor research reports: public summary pages; full reports are behind a download form)
> - **Date:** 2025 report: blog published 2025-07-23 (data as of June 2025). 2026 report: Q2 2026, page undated (© 2026); a Q3 2026 report ("The Speed Trap") exists and was not read
> - **URL:** https://www.faros.ai/blog/ai-productivity-paradox-report-2025 ; https://www.faros.ai/research/ai-acceleration-whiplash
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both public pages read in full as text; the gated full reports (method details, charts, recommendations) were not read. Several finer 2026 chart numbers shown to our fetch tool could not be confirmed in the page text and are left out
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (copyrighted)

## Summary
Faros compares the same teams at low and high AI-adoption quarters using telemetry (task trackers, IDEs, static analysis, CI/CD, version control, incident management, HR metadata), not surveys. In 2025 (10,000+ developers, 1,255 teams) high-adoption teams completed **21% more tasks** and merged **98% more PRs**, but **PR review time rose 91%**, PRs got **154% larger** and **bugs per developer rose 9%**, and there was **no significant company-level improvement** in throughput, DORA metrics or quality: review and downstream stages absorbed the gains. The 2026 update (22K developers, 4K teams, two years) reports the gap widening: PR size +51%, bugs per PR +28%, median review time 5×, incidents per PR 3×, code churn 10×. For a client heartbeat this is the strongest argument to show **review time, change size and incidents next to throughput**, because throughput alone rose while outcomes did not.

## Detailed notes

### 2025 report (public blog)
- **Data:** 10,000+ developers, 1,255 teams, multiple companies; up to two years of history aggregated by quarter; AI adoption = use of coding assistants (Copilot, Cursor, Claude Code, Windsurf).
- **Method:** per team, percent change between the two lowest- and two highest-adoption quarters; metrics standardized per company; Spearman rank correlation; reported only metrics with data from ≥6 companies and p < 0.05; outliers excluded.
- **Team-level results (high vs low adoption):** tasks completed +21%; PRs merged +98%; PR review time +91% (the human-approval bottleneck); tasks touched per day +9%; PRs per day +47% (more context switching); bugs per developer +9%; average PR size +154%; a modest link to fewer code smells and higher test coverage on limited data.
- **Company level:** no significant correlation between AI adoption and overall throughput, DORA metrics or quality KPIs. Faros attributes this to downstream bottlenecks (review, testing, release) and uneven adoption across interdependent teams ("Amdahl's Law").
- **Adoption patterns:** most companies passed 60% weekly active users only in the last 2–3 quarters; adoption uneven across teams; highest among newer hires; usage mostly autocomplete, with chat, review and agentic features largely unused.
- **Prescription (headline only):** lifecycle-wide modernization; five enablers: workflow design, governance, infrastructure, training, cross-functional alignment.

### 2026 report "The Acceleration Whiplash" (public page)
- **Data:** two years of telemetry, 22K developers, 4K teams; low vs high adoption within the same organizations; only statistically significant relationships reported.
- **Headline:** PR size +51%; bugs per PR +28%; median review time 5×; incidents per PR 3×; code churn 10×. Throughput up; bugs, incidents and rework rising faster.
- Claims "engineering maturity is not a shield" and that its data contradicts DORA 2025; argues for fixing quality at the authoring stage rather than downstream.

## Key quotes
1. "PR review time increases 91%, revealing a critical bottleneck: human approval." (2025 blog, findings summary)
2. "a system moves only as fast as its slowest link." (2025 blog)
3. "we observed no significant correlation between AI adoption and improvements at the company level." (2025 blog, finding #4)
4. "Volume is up, quality is down, and the gap between the two is widening as adoption deepens." (2026 page)
5. "Telemetry, not surveys." (2026 page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 (S-079): PR-to-merge time rose 56% after agent adoption; review capacity caps throughput | Independent vendor telemetry: review time +91% (2025), median review time 5× (2026) at high adoption | ✅ consistent direction (vendor data, method partly gated) |
| F-006: keep changes small; size feeds routing | PR size +154% (2025), +51% (2026) at high adoption | ✅ supports tracking size |
| DORA 2025 (S-432): throughput up, instability up | Faros 2026 agrees on instability; disputes that mature teams are protected | ⚠️ partial disagreement on who is affected |

## Relevance to our framework
- **(a) Pattern:** measure the **whole flow, not the coding step**: put throughput, review wait, change size and post-release incidents side by side, so a rise in agent output that review or production cannot absorb shows up the same week.
- **(b) Lightest adoption from existing data:**
  - *Review load:* open factory PRs awaiting a human ÷ `maxOpenPRs` (the review budget F-003/F-006 already set), and median wait from "ready for review" to first human review (forge timestamps).
  - *Change size:* median changed lines of merged factory PRs (forge; already an input to the routing ladder).
  - *Incidents per change:* releases marked "rolled back" plus AMS-lane `alert` work items linked by `Refs:` to a recent release, per merged change (signals release step + run log trigger).
  - *Churn proxy:* share of merged lines changed again within 21 days (git history), only if a client asks; it needs a small script, not a component.
- **(c) Values:** serves *Protect human attention* (review load is a first-class number, and the queue is already capped by it) and *Autonomy inside bounds* (throughput can rise only while stability holds). Strains nothing if the numbers come from the forge and run log.
- **Caution:** vendor marketing pages; the method is described but the full data and charts are gated; adoption is assistant use, not autonomous agent lanes.
