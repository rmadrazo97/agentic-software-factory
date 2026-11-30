# The Maintainability Gap: AI Code Quality in 2026

> **Source record**
> - **ID:** S-141
> - **Author / org:** GitClear (code-review and developer-analytics vendor); no individual author named on the page
> - **Type:** paper (industry research report; public abstract page of a gated whitepaper)
> - **Date:** 2026 (the page gives no publication date; it uses "2026 year-to-date" figures and cites GitClear's January 2026 report as prior work)
> - **URL:** https://www.gitclear.com/the_ai_code_quality_maintainability_gap
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the public abstract and its section summaries were read in full; the full PDF whitepaper is behind a lead-capture form and was not read, so the methodology (how AI-authored code is identified, which repos) and the detail of the "five tripwires" are missing
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted, "All rights reserved")

## Summary
GitClear's third annual look at AI-era code quality tracks seven to eight structural signals over 623 million analyzed code changes (2023 to 2026 year-to-date). Its headline is not that AI writes bad code, but that the default AI workflow optimizes for atomic deliverables (a happy path, a passing test, a closed ticket) while the work that keeps a codebase cheap to own (reuse, consolidation, touching old code) collapses. Duplication, copy/paste, error-masking and short-term churn rise; refactoring ("moved" lines), cross-file connectivity and maintenance of year-old code fall sharply. The report frames these as measurable signals a team can put tripwires on. For our factory it is the clearest quantitative case that throughput alone hides a growing maintenance bill, and that code-health signals must be part of the gate and the reporting.

## Detailed notes
**Dataset and framing.**
- 623 million analyzed changes, 2023 to 2026 (2026 figures are year-to-date). A side panel elsewhere on the page says "600M+ analyzed commits", so the unit is stated inconsistently. The page does not say how AI authorship is detected.
- Signals are split into **risk** behaviors (block duplication, within-commit copy/paste, error-masking constructs, two-week churn) and **reuse** behaviors (refactoring/moved lines, cross-file function connectivity, long-term legacy maintenance).
- It builds on two earlier GitClear reports: *AI Copilot Code Quality* (Feb 2025: 2024 was the first year in which within-commit copy/paste exceeded moved code; commits containing a duplicated block rose about 10x over two years) and *AI Coding Tools Attract Top Performers* (Jan 2026: heavy AI users out-produce non-users 4 to 10x, but most of that gap predates AI; against their own past, heavy users gained about 25% velocity).

**Risk signals (rising).**
- Within-commit copy/paste +41%; code block duplication +81%; error-masking constructs +47%; two-week code churn +15% (all vs 2023).
- Duplicated block = five or more consecutive repeated meaningful lines. Per million changed lines: 40.3 in 2023 to 73.0 in 2026 YTD, the highest on record. The report calls the cost a "propagation tax": changing one copy obliges the developer to find and evaluate every sibling, possibly in code they don't know.

**Reuse signals (falling).**
- Moved (refactored) code: 21% of changed lines in 2022, 13% in 2023, 3.8% in 2026 YTD (about -70% from 2023). Copy/paste: 9.4% (2022) to 15.7% (H1 2026). Developers are now "~5x" more likely to duplicate than refactor, versus a 2x preference for refactoring in 2022 (the cited figures give about 4x).
- Function connectivity (how often new code calls a different method or function) down 35%: 343 to 223 calls per thousand changed lines. New code is increasingly isolated in self-contained files: "duplicative reinvention" beating "progressively-improved reuse".
- Long-term update percent (changes that update or remove code last touched more than 12 months earlier) down 74%: 1.7% (2023) to 0.46% (2026 YTD). Old code is left "frozen" while the codebase grows outward with new v1 features.

**Recommendations (titles only; the detail is in the gated PDF).**
1. Budget for refactoring and legacy maintenance.
2. Put a tripwire on duplicate blocks.
3. Review explicitly for error-masking.
4. Direct coaching where judgment is thinnest.
5. Measure structure, not (just) volume.

**Caveats.** Vendor research that supports GitClear's own product (its site also sells PR-review tooling and live "industry charts"). Correlational: AI authorship share rises over the same window, but the page shows no causal design. Some units and baselines are inconsistent ("vs 2022" in the intro, "since 2023" in the body; per-million vs per-thousand). 2026 numbers are partial-year.

## Key quotes
1. "The throughput is real, but so is the debt it accrues" (abstract)
2. "New code is less and less woven into the existing codebase." (New code increasingly stands alone)
3. "Healthy, long-lived repositories require developers to periodically return to old code" (Legacy code: not gone, just forgotten)
4. "The biggest risk isn't that AI writes code your team can't maintain." (Five ideas inside the whitepaper)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-014 (Osmani): current metrics (velocity, PR counts, coverage) can't see the hidden cost of AI code | GitClear argues structural signals (duplication, moved code, connectivity, legacy updates) do make part of the cost measurable | ⚠️ differs in part: code-side decay is measurable; Osmani's human-understanding gap is not what these metrics capture |
| S-031 SlopCodeBench: agents degrade code over long-horizon iterative tasks | Industry-scale data show rising duplication and churn and falling reuse as AI authorship grows | ✅ consistent (different method: field data, not a benchmark) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** treat structural signals as routing inputs, not just reports. A change that adds a duplicated block (5+ lines), adds error-masking constructs (e.g. broad catch-and-ignore), or adds a new self-contained file that reimplements existing helpers should drop out of the auto-merge lane into light review. These are cheap deterministic checks.
- **(b) Learning criteria:** track the same signals per repo over time and per lane (autonomous vs. human). If the autonomous lane's duplication or churn rises faster than the human lane's, tighten its auto-merge tier; if it stays flat, widen it. This gives the learning loop an objective code-health signal alongside reverts.
- **(c) Keeping review sustainable:** the report's "budget for refactoring and legacy maintenance" maps to a scheduled maintenance lane (consolidation, deletion, updating old code) so codebase growth doesn't outpace review. Pair with S-142 (automated deletion).
- **New for our docs:** a factory KPI set should include "moved vs. copy/paste ratio", "duplicate blocks per kLOC changed" and "share of changes touching code older than 12 months", not just PR throughput.
