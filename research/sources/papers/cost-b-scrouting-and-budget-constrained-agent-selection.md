# Scrouting: Cost-Aware Routing of Coding Agents by Scouting the Repository First (+ "Beyond Leaderboard Ranks: Selecting Software Engineering Agents Under Budget Constraints")

> **Source record**
> - **ID:** S-416
> - **Author / org:** Scrouting: Ishaan Bhola, Adithyan Krishnan, Mukunda NS, Dhruv Jaglan. Beyond Leaderboard Ranks: Srinath Srinivasan, Tim Menzies
> - **Type:** paper (folder: `papers/`)
> - **Date:** Scrouting arXiv v1 2026-08-05, v2 2026-11-18. Beyond Leaderboard Ranks arXiv v1 2026-11-16
> - **URL:** https://arxiv.org/abs/2608.04804 (HTML: https://arxiv.org/html/2608.04804) · https://arxiv.org/abs/2611.21515 (HTML: https://arxiv.org/html/2611.21515)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both read in HTML through a summarising fetcher; the last ~5% of Scrouting (appendix tail) not read; numbers below were in the extracted text
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted; arXiv default licence)

## Summary
Two late-2026 papers that test the central Q31 question on coding-agent benchmarks: does choosing among models per task beat always using the best one? **Scrouting** replays learned routers on public per-task results for three SWE-bench variants and finds none beats "always the strongest model" on solve rate; its own system matches the best model at about one-fifth of the cost, but an ablation shows the gain comes from a cheap repository-scouting *handoff*, not from routing. **Beyond Leaderboard Ranks** re-analyses 58,197 run–task records from the Holistic Agent Leaderboard and shows most accuracy–cost steps between agents are statistically unresolved, published costs can be off by up to 11.7x, and simple successive halving finds a good-enough agent with 6.6% of the evaluation spend.

## Detailed notes

### Scrouting (SuperScout)
- **Motivation study (§3.2, App. A).** Learned routers (kNN, logistic and MLP heads, clustering, a language-rule baseline) replayed on public per-task results of SWE-bench Verified, Multilingual and Pro. Solve sets across models are nearly nested (mean containment 0.941, 0.912, 0.773), so there is little complementarity to exploit. Best-router-minus-best-model gaps: −0.006, +0.010, −0.004, all within noise. Hence the paper targets cost, not accuracy.
- **System.** A 7B "scout" model (SuperScout-7B) explores the repository and writes a structured handoff; reproduction claims in the handoff are checked in a sandbox and false ones dropped. A router uses the scout's hidden states plus the task text to pick one of four "fixers" (Claude Opus 4.6, GPT-5.2, Kimi K2.5, Gemini 3 Flash). New fixers need no retraining. The scout costs under half a cent of GPU time per task.
- **Results (SWE-bench Pro, Python slice, 266 tasks, capped budget tier).**
  - SuperScout: 159 solves (59.77%), $0.137/task, $0.230/solve (all-in, incl. scout GPU and sandbox).
  - Opus 4.6 solo (best single model): 158 solves (59.40%), $0.757/task, $1.274/solve (API only).
  - Kimi K2.5 solo (cheapest fixer): 149 solves, $0.190/solve.
  - Kimi K2.5 **with the handoff and no router**: 159 solves, $0.227/solve, i.e. it ties the routed system.
  - The router's diversions to Gemini 3 Flash added no solves. Authors claim a *match*, not a win.
- **Limitations (authors).** One benchmark slice (effectively three repositories); a one-task edge; calibration study n≈100 with no significant per-fixer effects; observational handoff comparisons; list-price cost snapshots; router features tied to one scout checkpoint.

### Beyond Leaderboard Ranks
- **Data.** 58,197 run–task records from 379 HAL trace archives; seven benchmarks kept (262 runs, 20,633 cells). SWE-bench analysis: 34 runs on 48 shared tasks (SWE-bench Verified Mini).
- **Method.** Build each benchmark's accuracy–cost Pareto frontier; test each step with exact McNemar on paired task outcomes, Benjamini–Hochberg at q = 0.05. "Unresolved" means insufficient evidence, not equivalence.
- **Findings.** 27 of 35 frontier steps are unresolved. On SWE-bench a $34.16 run trails the $170.78 leader by 14.6 pp, yet the difference is unresolved, so the 5x premium is not statistically justified. Published costs differ from reconstructed token costs by up to 11.7x (prompt-cache double counting, old price sheets). Picking mid-difficulty task subsets underestimated full-run cost by 20.4%.
- **Successive halving.** Equal dollar budgets per round, drop the lower half each round. Reaches the selection target on SWE-bench after $353.62, 6.6% of the $5,399.89 exhaustive cost; cheapest on six of seven benchmarks. Advantage narrows when task costs are not known in advance.
- **Recommendations.** Report uncertainty with cost; treat unresolved comparisons as "evaluate more"; track evaluation and deployment budgets separately; keep token, cache and price data; use successive halving as the baseline; validate on the team's own backlog.
- **Limitations.** 48 SWE tasks; binary labels; replay of historical data; API-token costs only (no hosting, tools or human review).

## Key quotes
1. Scrouting §3.2: "no learned router we tested exceeded the solve rate of always picking the strongest model"
2. Scrouting abstract: "the handoff rather than the routing decision carries the result"
3. Beyond Leaderboard Ranks abstract: "Leaderboard ranks give weak evidence for this decision."
4. Beyond Leaderboard Ranks: "statistical non-rejection does not establish practical equivalence."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Public rankings do not transfer; a second runner needs a score on the client's own work ([agents](../../../docs/agents/README.md), citing S-392, S-393) | Leaderboard ranks are weak evidence; most frontier steps are statistically unresolved; validate on your own backlog | ✅ confirmed (independent support) |
| `replay` caps a set at 200 runs and shows worst-case cost first | Successive halving reaches a good selection with 6.6% of exhaustive spend; costs must be reconstructed from tokens, not trusted from reports | ✅ consistent; suggests a cheaper replay schedule |

## Relevance to our framework
Execution plane (runners, `replay`) and Q31. The strongest evidence found that, for agentic coding, **per-task model routing does not beat one strong model on quality**; savings come from cheaper models made good enough by better context, and selection noise is larger than most leaderboard gaps.
- **(a) Pattern:** "one strong model, plus cheap context work in front of it"; and "select runners with uncertainty-aware, budgeted evaluation, not ranks".
- **(b) Lightest adoption:** keep one runner per agent in v1 (as the agents design already does). Spend effort on context handoff (the repo map/onboarding brief) rather than a router. Optionally give `replay` a successive-halving mode over candidate runners and show a McNemar-style "resolved / unresolved" verdict next to the score, so a person does not promote on noise.
- **(c) Values:** serves *thin by default* (no router), *protect human attention* (the promotion PR says whether the difference is real) and *the client owns it* (scored on their backlog). No strain found.
