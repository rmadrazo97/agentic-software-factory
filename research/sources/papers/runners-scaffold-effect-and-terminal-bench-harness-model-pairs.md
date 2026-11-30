# The Scaffold Effect in Coding Agents: Harness Choice as a Hidden Variable in Coding-Agent Evaluation (+ "Terminal-Bench Leaderboard Rankings: Luck or Skill?" and the Terminal-Bench leaderboard format)

> **Source record**
> - **ID:** S-392
> - **Author / org:** Naman Vats, Oleg Golev (paper); "nateg551015" on LessWrong (leaderboard analysis); Terminal-Bench (Stanford, Laude Institute, Harbor) for the leaderboard page
> - **Type:** paper (+ blog post, + benchmark leaderboard)
> - **Date:** paper v1 2026-06-08 (preliminary; under review at the 5th DL4C Workshop @ ICML 2026); LessWrong post 2026-08-05; leaderboard living
> - **URL:** https://arxiv.org/abs/2607.22585 (listed at https://icml.cc/virtual/2026/82739, which returned HTTP 503) · https://www.lesswrong.com/posts/GiPmLmmbT6DyrwYkH/terminal-bench-leaderboard-rankings-luck-or-skill · https://www.tbench.ai/leaderboard/terminal-bench/2.0
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (paper: abstract and metadata only, PDF not read; LessWrong post read via fetch-tool summary with short quotes; leaderboard page rendered without table rows, only column headers)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted)

## Summary
Three views of the same point: on agent benchmarks the unit that is scored is a **harness + model pair**, and the harness is a large, often unreported variable. The Terminal-Bench leaderboard lists MODEL and AGENT as separate columns (with resolution rate, cost and tokens), so each row is a pair. The Scaffold Effect paper runs two models through three open-source harnesses (Goose, OpenCode, OpenHands-SDK) and finds pass rates within a model differ by only 0 to 8 points, but tokens per solved task differ by up to 40x; it recommends choosing pairs by pass rate under token and latency budgets and always reporting the harness. The LessWrong analysis of public Terminal-Bench 2.0 trajectories finds most adjacent leaderboard ranks are statistical ties, and that holding the model fixed while changing the scaffold spreads scores more than swapping the #2 and #3 entries (e.g. 15 points for Claude Opus 4.5 across 4 scaffolds).

## Detailed notes

### Terminal-Bench leaderboard (format only)
- The page hosts Terminal-Bench 2.0 and a newer Terminal-Bench 4.1 board; columns: rank, model, agent, resolution rate, cost, tokens; charts show resolution rate with 95% CI whiskers. The table rows did not render for the fetch tool, so no entries are recorded here.

### Scaffold Effect paper (abstract-level)
- Problem: leaderboards rank by model name and pass rate while under-specifying the harness that supplies tools, manages context and decides when to stop.
- Setup: Qwen 3.6 Plus and MiniMax M2.5 x Goose, OpenCode, OpenHands-SDK, on a stratified 50-task subset of Terminal-Bench Pro.
- Findings: up to 40x difference in tokens per solved task across harnesses; paired within-model pass-rate differences 0 to 8 points, with confidence intervals including zero except for the largest gap; failure patterns recur across models, suggesting harness-level biases independent of the model.
- Recommendations: model name alone is an incomplete comparison unit; select harness-model pairs by pass rate under token and latency budgets; report tokens, latency and full harness specification. Configs, raw logs and analysis scripts released.
- Caveat: small task set, two open-weight-class models, preliminary workshop paper.

### LessWrong: "Terminal-Bench Leaderboard Rankings: Luck or Skill?"
- Data: public Terminal-Bench 2.0 entries (agent + model pairs) via a trajectories dataset (`yoonholee/terminalbench-trajectories`); 89 tasks, at least 5 tries each, 52,104 trials.
- Method: task-clustered bootstrap CIs, Benjamini-Hochberg correction, tasks weighted equally.
- Findings: 24 of 25 adjacent pairs statistically indistinguishable; ranks 5 to 13 span about 5 points; about 23% of 325 pairs statistically equivalent; trial consistency fairly high (ICC 0.5 to 0.8), so uncertainty comes from few tasks; treating trials as independent halves the CIs misleadingly.
- Same model, different scaffolds: Claude Opus 4.5 15-point span (4 scaffolds); Claude Haiku 4.5 22 points (2); Claude Opus 4.6 8 points (2); Qwen3-Coder-480B 6 points (3); Gemini 3 Pro 4 points (4), the only scaffold-insensitive one.
- Caveats from the author: scaffold and agent are confounded (each scaffold appears with one agent); only 89 tasks; numbers may differ slightly from the official board.

## Key quotes
1. "the harness that manages each agent/model can be of far more importance than the chosen agent" (LessWrong)
2. "Terminal-Bench 2.0, one of the best agent benchmarks, runs agents on 89 tasks with at least 5 tries per task." (LessWrong)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21: Terminal-Bench reports harness+model pairs | Leaderboard has separate MODEL and AGENT columns | ✅ confirmed (format; rows not read) |
| Q21: same model, different scaffold gives different results | Up to 15 to 22 points spread for some Claude models on TB2 public data; 0 to 8 points pass rate but up to 40x tokens in a controlled small study | ✅ confirmed; size varies by model |

## Relevance to our framework
- **The registry entry is the pair:** the factory should record and score "runner profile = harness name+version + model ID + config", never a model alone; a model upgrade inside a different harness is a different candidate.
- **Cost is where harnesses differ most:** compare pairs on pass rate *and* tokens/cost per accepted task and latency; a harness that triples tokens for the same pass rate is a regression for SMB budgets.
- **Small replay sets are noisy:** with tens of tasks, a few points is a tie; promote only on a clear margin, or on equal quality with lower cost.
- **Light for solo/SMB:** pick one harness per lane, keep it fixed while trialling a new model (and vice versa), so only one variable changes per upgrade.
