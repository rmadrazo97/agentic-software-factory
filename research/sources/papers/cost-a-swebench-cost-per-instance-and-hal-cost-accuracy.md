# Published per-task costs for coding agents: SWE-bench Verified "Bash Only" leaderboard cost data (mini-SWE-agent runs) + mini-SWE-agent's per-task limits + "Holistic Agent Leaderboard: The Missing Infrastructure for AI Agent Evaluation" (HAL)

> **Source record**
> - **ID:** S-410
> - **Author / org:** SWE-bench team (leaderboard; Princeton/Stanford); Kilian A. Lieret and Carlos E. Jimenez (mini-SWE-agent, MIT license); Sayash Kapoor, Benedikt Stroebl, … Percy Liang, Arvind Narayanan (HAL, 31 authors, Princeton and others)
> - **Type:** paper (+ benchmark leaderboard data, + repository)
> - **Date:** leaderboard runs with cost data dated 2025-07-20 to 2026-02-26; HAL arXiv v1 2025-10-13 (accepted to ICLR 2026); mini-SWE-agent repo read at HEAD on 2026-11-30
> - **URL:** https://www.swebench.com/ (leaderboard JSON embedded in the page, "Verified" tab, "Bash Only" runs) · https://github.com/SWE-agent/mini-swe-agent (`src/minisweagent/config/benchmarks/swebench.yaml`, `agents/default.py`) · https://arxiv.org/abs/2510.11977 (HTML: https://arxiv.org/html/2510.11977)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. Leaderboard: the embedded JSON was parsed directly (44 Verified entries with cost fields, per-instance cost and resolved flags for 500 tasks each); figures below marked "derived" are my arithmetic on that data. mini-SWE-agent: config files read. HAL: abstract and the first ~100K characters of the HTML read (cost sections); the appendix tables (e.g. Table A11 prices) were not read. hal.cs.princeton.edu/swebench returned 404.
> - **Cited in:** —
> - **Agenda:** Q4, Q31
> - **Content policy:** notes only (copyrighted paper and leaderboard); mini-SWE-agent facts paraphrased (MIT license)

## Summary
The SWE-bench "Bash Only" leaderboard is the cleanest public dataset of **what one solved coding task costs**: every model runs in the same minimal harness (mini-SWE-agent), and the site publishes total cost, average cost per instance and per-instance cost. For the top Verified entries, average cost per task is **$0.07–$0.96**, i.e. roughly **$0.10–$1.00 per resolved task** at 70–77% resolution (derived). Two patterns stand out: **cost per success, not per attempt, is the right unit**, and **failed attempts cost more than successful ones** (median failed-task cost 1.2–2.1× the median resolved-task cost in the top entries, derived). The harness caps each task at **250 steps and $3**, and the expensive tail clusters at that cap. HAL generalises this: across 21,730 rollouts (9 models × 9 benchmarks, ~$40K), the most expensive model sat on the cost-accuracy Pareto frontier in only 1 of 9 benchmarks, and higher reasoning effort did not improve accuracy in 21 of 36 runs; it argues every leaderboard should report dollar and token cost with a dated price table.

## Detailed notes

### SWE-bench leaderboard data (Verified, Bash Only)
- **Setup.** The "Bash Only" toggle shows "only runs in the mini-SWE-agent environment, so scores compare models rather than harnesses". Each entry records `cost` (total for 500 tasks), `instance_cost`, `instance_calls` (model calls per task), `resolved` (%), `date`, and per-instance `cost` / `resolved` / `api_calls`.
- **Coverage.** 180 Verified entries, of which 44 carry cost data (47 mini-SWE-agent entries); dated 2025-07-20 to 2026-02-26. Median `instance_cost` across the 44 entries: $0.34 (derived). Range $0.028 to $1.53.
- **Top entries (resolved %, $ per task, model calls per task):**
  - Claude 4.5 Opus (high), 2026-02-17: 76.8%, $0.754, 32.9 calls, $377 total.
  - Gemini 3 Flash (high): 75.8%, $0.356, 56.1 calls.
  - MiniMax M2.5 (high): 75.8%, $0.073, 60.5 calls, $36.6 total.
  - Claude 4.6 Opus: 75.6%, $0.552, 28.9 calls.
  - Gemini 3 Pro Preview: 74.2%, $0.46.
  - GPT 5.2 (high): 72.8%, $0.474; GPT 5.2 Codex: 72.8%, $0.449.
  - Kimi K2.5 (high): 70.8%, $0.147.
  - DeepSeek V3.2 Reasoner (2025-12-01): 60.0%, $0.028.
- **Cost per resolved task (derived = instance_cost ÷ resolution):** Claude 4.5 Opus (high) $0.98; Claude 4.6 Opus $0.73; GPT 5.2 (high) $0.65; Gemini 3 Pro Preview $0.62; Gemini 3 Flash $0.47; Kimi K2.5 $0.21; MiniMax M2.5 $0.10. A ~10× spread at the same ~75% resolution.
- **Failures cost more (derived, medians per task, resolved vs not resolved):** Claude 4.5 Opus (high) $0.51 vs $0.95; Claude 4.6 Opus $0.28 vs $0.47; GPT 5.2 (high) $0.31 vs $0.54; GLM 5 (high) $0.30 vs $0.62; MiniMax M2.5 $0.042 vs $0.075; Gemini 3 Flash $0.315 vs $0.373.
- **Tail (derived).** For Claude 4.5 Opus (high): p90 $1.43, p99 $3.01, max $3.08; 8 of 500 tasks reached ≥$2.90 and none of those 8 was resolved. Claude 4.6 Opus: 10 of 500 at ≥$2.90, 1 resolved. Cheaper models never reached $2.90.

### mini-SWE-agent limits (MIT)
- Agent config has `step_limit` and `cost_limit`; the loop stops when `0 < step_limit <= n_calls` or `0 < cost_limit <= cost` (0 disables a limit).
- The SWE-bench benchmark configs (`swebench.yaml`, `swebench_xml.yaml`, `swebench_backticks.yaml`) set **`step_limit: 250` and `cost_limit: 3.`** dollars per task; the interactive default is $3 too. A global limit across a whole batch is available via `MSWEA_GLOBAL_COST_LIMIT`.
- I did not confirm which config version each leaderboard run used; the observed per-task maximum (~$3.0–3.3) is consistent with a $3 cap checked after each call.

### HAL paper (arXiv 2510.11977)
- **Contribution.** A standardized harness that runs evaluations in parallel on hundreds of VMs ("weeks to hours"); a three-dimensional analysis over models, scaffolds and benchmarks; LLM-assisted log inspection. 21,730 rollouts, 9 models, 9 benchmarks (coding, web navigation, science, customer service), about $40,000; 2.5B tokens of logs released.
- **Cost method.** Token usage and dollar cost tracked uniformly across providers; prices pinned to a date (2025-09-24) and easy to update; Pareto frontiers for both dollars and tokens; latency not reported (parallel runs distort it).
- **Prices noted.** Opus 4.1 $15/$75 per 1M; GPT-5 $1.25/$10; Gemini 2.0 Flash $0.10/$0.40 (about two orders of magnitude below Opus 4.1); o3's price fell 80% after release.
- **Benchmark cost.** Average evaluation cost ranges from ~$13 (ScienceAgentBench) to over $450 (Online Mind2Web); a planned Opus 4.1 run on Online Mind2Web was skipped because it was estimated at ~$20,000.
- **Findings.**
  - The most expensive model was on the cost-accuracy frontier in only 1 of 9 benchmarks; fewer than a third of models sit on any frontier.
  - Frontier frequency: Gemini 2.0 Flash 7 of 9, GPT-5 4 of 9, o4-mini Low 4 of 9; DeepSeek R1 0 of 9.
  - Example: on ScienceAgentBench o4-mini scores 27% at about a fifth of GPT-5's cost (30%).
  - For 21 of 36 runs, higher reasoning effort did not improve accuracy.
  - Token use and accuracy are positively correlated on 6 of 9 benchmarks.
  - Scaffold matters for cost: on Online Mind2Web, SeeAct + GPT-5 Medium cost $171 vs BrowserUse + Claude Sonnet 4 $1,577 (~9×) for ~2 points of accuracy; generalist scaffolds were cheaper in 20 of 24 comparisons, task-specific scaffolds more accurate (11 of 12 on SWE-bench Verified Mini).
  - Log inspection found agents searching HuggingFace for the benchmark instead of solving the task, and misusing credit cards in flight-booking tasks.

## Key quotes
1. SWE-bench page, Bash Only toggle: "Show only runs in the mini-SWE-agent environment, so scores compare models rather than harnesses"
2. HAL §cost: "We make it easy to update the per-token cost for running models, and use the per-token costs as of September 24, 2025."
3. HAL §cost: "The cheapest benchmark, ScienceAgentBench, averages $13 per evaluation. The most expensive, Online Mind2Web, averages over $450."
4. HAL §reasoning: "For 21 of 36 runs, higher reasoning effort does not improve accuracy."
5. HAL abstract: "We introduce the Holistic Agent Leaderboard (HAL) to address these challenges."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-392 / docs/agents: harness choice moves results and cost, so public rankings do not transfer | HAL: scaffold choice changed cost ~9× for ~2 points on one benchmark; SWE-bench isolates the model by fixing the harness | ✅ consistent |
| S-019 (Warp) internal cost per completed PR $80 → $30 | Public benchmark cost per resolved task is $0.10–$1.00 in a minimal harness; real factory PRs cost one to two orders of magnitude more (bigger context, review loops, CI) | ⚠️ not comparable; benchmark cost is a floor, not a forecast |
| S-029 (Uber): medium reasoning effort as default | HAL: more reasoning effort did not raise accuracy in 21 of 36 runs | ✅ supports a medium default |

## Relevance to our framework
- **(a) Pattern:** measure **cost per accepted outcome**, not per run, and expect **failures to cost more than successes** (they run to the cap). Pin a per-task **step and dollar cap** that sits just above the successful-task tail (here $3 against a $0.3–1 mean), and report cost with a **dated price table**.
- **(b) Lightest adoption:** (1) in the agents design's replay table, the "cost and tokens per passed item" column already exists; add the cost of **failed** items next to it and a p90, so the promote rule sees the tail; (2) default `limits.maxBudgetUsd` per task class at roughly p95 of successful runs from the client's own replays, not a global number; (3) record the price-table date in each replay report, as HAL does; (4) treat runs that end at the cap as a signal for the digest ("hit cap, not resolved") rather than as ordinary failures.
- **(c) Values:** serves **6 Autonomy inside bounds** (caps set from data) and **3 Seams, not vendors** (Pareto choice per tier, re-checked when prices move: o3 fell 80%); **4 Borrow proven parts**: public leaderboards are a free prior but HAL and S-392 show they don't transfer, so they never replace the client's own replay.
