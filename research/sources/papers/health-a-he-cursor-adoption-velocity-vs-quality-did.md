# Speed at the Cost of Quality: How Cursor AI Increases Short-Term Velocity and Long-Term Complexity in Open-Source Projects (arXiv title v2: "Does AI-Assisted Coding Deliver? A Difference-in-Differences Study of Cursor's Impact on Software Projects") + follow-up "AI IDEs or Autonomous Agents? Measuring the Impact of Coding Agents on Software Development"

> **Source record**
> - **ID:** S-394
> - **Author / org:** Hao He, Courtney Miller, Shyam Agarwal, Christian Kästner, Bogdan Vasilescu (Carnegie Mellon University). Follow-up: Shyam Agarwal, Hao He, Bogdan Vasilescu
> - **Type:** paper
> - **Date:** arXiv v3 2026-01-26; accepted at MSR '26 (Rio de Janeiro, April 2026, DOI 10.1145/3793302.3793349). Follow-up: arXiv 2601.13597, v1 2026-01-20, v2 2026-01-27
> - **URL:** https://arxiv.org/abs/2511.04427 (HTML read: https://arxiv.org/html/2511.04427v3) + follow-up https://arxiv.org/abs/2601.13597
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: main paper read up to and including the conclusion and robustness checks (first ~100k characters of the HTML); the appendix with alternative estimators (TWFE, Callaway and Sant'Anna) was not read. Follow-up paper: abstract page only
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (both papers are CC BY 4.0; we keep notes and short attributed quotes)

## Summary
The strongest causal-design field evidence so far on what AI coding tools do to code health. Using staggered difference-in-differences on 806 GitHub projects that adopted Cursor (vs. 1,380 matched non-adopters), the authors find a large but **transient** velocity gain (only the first two months are significant) and a **persistent** rise in SonarQube static-analysis warnings (+30%) and cognitive complexity (+42%). A dynamic panel model then links the extra warnings and complexity to the later slowdown: the debt eats the speed. A follow-up by the same group on autonomous coding agents finds the same shape (warnings about +18%, complexity about +39%). Together with GitClear (S-141) and SlopCodeBench (S-031), it moves "agents erode code health" from anecdote to measured effect, and names quality assurance as the bottleneck.

## Detailed notes
**Question and design (§3).**
- RQ: how does adopting an LLM agent assistant (Cursor) affect project-level velocity and code quality?
- Treated: 806 repos (≥10 stars, non-fork) that committed Cursor config files (`.cursorrules` or `.cursor/`), found via GitHub code search (3,306 candidates as of March 2025). Adoption mostly August 2024 to March 2025.
- Control: 1,380 never-adopting repos by propensity-score matching (1:3 nearest neighbour, same primary language, six months of pre-adoption history from GHArchive; AUC 0.83 to 0.91).
- Window: January 2024 to August 2025, monthly panel. Estimator: Borusyak et al. imputation DiD for staggered adoption, log outcomes; pre-trend tests pass for every outcome.
- Velocity = commits and lines added. Quality = SonarQube Community: static-analysis warnings (reliability, maintainability, security issues), duplicated-line density, cognitive complexity. Covariates: LOC, age, contributors, stars, issues.

**Average effects on adopters (Table 2).**
| Outcome | Effect |
|---|---|
| Commits | +2.6% (text says not significant) |
| Lines added | +28.6% |
| Static-analysis warnings | +30.3% |
| Duplicated-line density | +7.0% (not significant) |
| Cognitive complexity | +41.6% |

**Time course (§4.1).** Velocity: month one commits about +55% and lines added about +281%; month two about +15% and +48%; nothing significant after that. Quality effects persist past the adoption period (shown in a figure, not tabulated in the text).

**Mechanism (§4.2, Arellano-Bond panel GMM).**
- More lines added raise future complexity but not future warnings; codebase growth absorbs much of the variance in both.
- Warnings and complexity both **lower future velocity**: doubling complexity is associated with about 64.5% fewer lines added; doubling warnings with about 50.3% fewer.
- After controlling for these dynamics, Cursor still raises complexity by about 9% on its own.
- The authors estimate that roughly a 5x rise in warnings or a 3x rise in complexity would cancel the velocity gain.

**Robustness (§4.3).** Stronger quality effects where adoption is intense (Cursor-file editors make ≥80% of commits) or Cursor rules keep being edited; findings hold when excluding the 382 treated repos with traces of other AI tools (345 Copilot, 63 Claude Code, others), and under activity filters.

**Limitations (authors).** Only projects that commit Cursor config are observed (selection); usage intensity, Cursor version and model unknown, so effects are intent-to-treat; unobserved confounders; open source only, mostly JS/TS/Python, during a fast-moving period.

**Implications (authors, §5).** Scale QA with AI-era velocity: refactoring sprints triggered by quality metrics, test-coverage requirements tied to lines added, rules files that encode quality standards; tool makers should build quality support into agents (suggest tests, flag needless complexity, possibly throttle when debt is high); review AI code for whether a simpler implementation exists.

**Internal inconsistencies we noticed.** Complexity is +41.6% in Table 2 but "25.1%" in §5.1.2 and "25%" in §5.2; commits carry significance stars in Table 2 but are called non-significant in the text. We quote the Table 2 values.

**Follow-up: agents vs. AI IDEs (arXiv 2601.13597, abstract only).** Same staggered-DiD method with matched controls on the AIDev dataset of agent-authored PRs. Large, front-loaded velocity gains appear only when an agent is the **first** observable AI tool in a project; projects with prior AI-IDE use see little or short-lived throughput gain. Quality risk persists in all settings: static-analysis warnings about +18%, cognitive complexity about +39%. Duplication and comment density are measured but their figures are not in the abstract.

## Key quotes
1. "Our study identifies quality assurance as a major bottleneck for early Cursor adopters" (Abstract, v3)
2. "increases in static analysis warnings and code complexity are major factors driving long-term velocity slowdown" (Abstract, v3)
3. "The only significant development velocity gain is in the first two months post Cursor adoption." (§4.1.1)
4. "Cursor adoption produces substantial but transient velocity gains alongside persistent increases in technical debt" (Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-141 (GitClear): duplication rises sharply with AI code | Duplicated-line density +7.0%, not significant; the strong effects are on warnings and cognitive complexity | ⚠️ differs: in this causal design duplication is the weakest signal; complexity and warnings are the strong ones |
| S-031 (SlopCodeBench): agent code erodes (complexity concentrates) over iterations | Field data: cognitive complexity +41.6% persists after adoption; agents +39% in the follow-up | ✅ consistent (field data, not benchmark) |
| F-006: keep the codebase sustainable with cleanup agents and code-health tripwires | Authors recommend metric-triggered refactoring and QA that scales with lines added; debt measurably cancels the speed gain | ✅ supports |
| F-003: review capacity, not agent capacity, is the binding constraint | "quality assurance as a major bottleneck" | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** measure code health as a *trend against the project's own baseline* (warnings, cognitive complexity, duplication per changed line), because the damage shows up after the velocity spike, and complexity, not duplication, is the leading indicator.
- **(b) Lightest adoption:** no new component. The project verify skill (F-007) records the client's existing static-analysis numbers on each merged change; the service already stores per-change telemetry, so the weekly heartbeat and `core:context-review` (docs/context) can show "complexity and warnings per 1k lines added, autonomous vs. human lane". A rising slope on the autonomous lane is the signal to tighten its merge tier (F-006 learning loop) or schedule a cleanup item; it never loosens a tier by itself.
- **(c) Values:** serves *Protect human attention* (debt grows review cost later) and *Autonomy inside bounds* (a fixed, numeric check decides, not a model). Strains *Thin by default* only if we build our own analyzer; we must not: the client's own Sonar/ESLint/linters supply the numbers (*Borrow proven parts*, *The client owns it*).
- **Closed designs:** fits docs/agents (fixed checks set merge tiers; `core:verify` may only raise a tier) and F-006 implication 4 (cleanup agents with tripwires) without changing the manifest.
