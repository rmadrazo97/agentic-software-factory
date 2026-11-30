# SlopCodeBench: Benchmarking How Coding Agents Degrade Over Long-Horizon Iterative Tasks

> **Source record**
> - **ID:** S-031
> - **Author / org:** Gabriel Orlanski, Devjeet Roy, Alexander Yun, Changho Shin, Alex Gu, Albert Ge, Dyah Adila, Nicholas Roberts, Frederic Sala, Aws Albarghouthi (University of Wisconsin–Madison, SprocketLab; supported by a Snorkel AI Open Benchmarks grant)
> - **Type:** paper (+ repository + leaderboard site)
> - **Date:** arXiv v1 2026-03-25; v2 2026-05-07 (listed as NeurIPS 2026 poster)
> - **URL:** https://arxiv.org/abs/2603.24755 (+ HTML: https://arxiv.org/html/2603.24755 ; site/leaderboard: https://scbench.ai ; code: https://github.com/SprocketLab/slop-code-bench)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (v2 main body sections 1–3, abstract, appendix headings; repo README; scbench.ai front page)
> - **Cited in:** landscape/01 §1 (SlopCodeBench); landscape/01 header reliability note
> - **Content policy:** notes only, although the paper is CC BY 4.0 and the repo is MIT (short quotes attributed below)

## Summary
SlopCodeBench (SCBench) evaluates coding agents that must repeatedly extend *their own* code as a specification evolves across checkpoints, with only a black-box CLI/API contract and a hidden test suite. Beyond correctness it tracks two quality signals: **structural erosion** (share of complexity mass in functions with cyclomatic complexity > 10) and **verbosity** (share of lines flagged by 137 AST-grep rules or detected as clones). No agent solves any problem end-to-end; quality degrades in most trajectories, and agent code is markedly more verbose and eroded than code in 473 human-maintained Python repositories. Quality-focused prompts improve initial quality but do not stop the degradation. It is the empirical backbone for Horthy's "know your enemy" argument.

## Detailed notes
**§1 Introduction.** Single-shot benchmarks hide design problems; existing iterative benchmarks either decompose a reference solution or replay human commit histories, so the agent never pays for its own early design decisions. Four requirements: agent builds on its own prior code; problems specify external behavior only; truly hidden tests; language-agnostic black-box contracts. Running example: a code-search CLI across 5 checkpoints (Python exact/regex → JS and C++ → AST patterns with metavariables → selector rules and auto-fix → Go, Rust, Java). Contributions (v2): 36 problems / 196 checkpoints; best strict solve 14.8%, none fully solved; erosion rises in 77% and verbosity in 75.5% of trajectories; comparison to human repos; prompting study.

**§2 Benchmark design.**
- Principles: no prescribed internal interfaces; no test feedback (agents see only spec prose and examples); black-box, language-agnostic contracts with output normalization. Only Python is evaluated (cost).
- Task formulation: each checkpoint starts from the previous workspace *without* prior conversation context; a bad architecture at checkpoint *i* becomes the foundation for *i+1*. Problems hand-written by the authors; anything solvable one-shot by frontier agents was removed.
- Quality metrics: mass(f) = CC(f) × √SLOC(f); erosion = share of mass in functions with CC > 10 (threshold from common tooling). Verbosity = (AST-grep-flagged lines ∪ clone lines) / LOC, with **137** targeted rules derived from observed verbose agent code, best practices and widely cited anti-patterns. The authors argue against composite scores like the Maintainability Index because erosion and verbosity are independent failure modes.
- Correctness: core, error, functionality and regression test categories; "strict" requires all tests including regressions; "isolated" excludes regressions to separate cascading failures.

**§3 Results (15 models, six providers, native harnesses, 2-hour cap, fresh Docker per checkpoint).**
- RQ1: no problem solved; best strict checkpoint solve 14.8%, isolated solve peaks at 28.1%, best core solve 67.3% (Opus 4.5). Core pass rate falls from 64.6% to 35.5% across progress; cost per checkpoint rises 2.2× while relative lines changed fall from 97.4% to 29.5%. 13.18B tokens recorded overall.
- RQ2: erosion rises in 77% of trajectories, verbosity in 75.5%; mean count of functions with CC ≥ 10 rises 3.6 → 23.7, mean max CC 27.5 → 69.0. Duplication grows 96% while rule-violation density barely moves: agents rewrite existing code rather than adding fresh violations. Example function grows 38 → 240 lines across 8 checkpoints.
- RQ3: vs. 473 Python repos (13,667 sampled commits) agent code is 2.3× more verbose and 2.0× more eroded; only 18 repos exceed the agent verbosity mean; agents accumulate verbosity ~7× faster per step; erosion rises in 77% of agent trajectories vs. 53% of human repos. Human repos show a small post-2024 uptick in erosion.
- RQ4: "anti_slop" and "plan_first" prompts cut initial erosion by up to 62.3% and verbosity by up to 34.8%, but degradation slope stays ~1.3 pp per checkpoint and cost per checkpoint rises 12.1% on average.

**Site / repo (Nov 2026).** scbench.ai shows v1.0 with 36 problems, 196 checkpoints, 22 models; the leaderboard ranks by *isolated* solve rate (top entries ~32% for "GPT 5.6 Sol", ~31.6% "GPT 6 Astra", ~29.6% Opus 5.5), with erosion and verbosity columns. Problems moved to a separate `scb-problems` repo; also published as a Harbor dataset. Repo is MIT-licensed and positioned as a "community-driven evaluation primitive".

## Key quotes
1. "Every design decision in software engineering is a compromise with unknown future requirements." (§1)
2. "no agent fully solves any problem end-to-end, and the best agent passes 14.8% of checkpoints" (Abstract)
3. "Compared to 473 open-source Python repositories, agent code is 2.3x more verbose and 2.0x more eroded" (Abstract)
4. "Explicit quality guidance reduces initial verbosity and erosion by up to a third, without affecting degradation rates." (Abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Built with "Gabe Waransky's lab" at University of Wisconsin | Lead author is **Gabriel Orlanski**, UW–Madison (SprocketLab, with faculty Frederic Sala and Aws Albarghouthi) | ⚠️ differs (name misspelled from auto-transcript) |
| Measures how models evolve a codebase over time across checkpoints | Exactly the design | ✅ confirmed |
| Scores "200+ code-quality rules" | Paper: 137 AST-grep rules + clone detection; "200 custom rules" comes from Horthy's talk only | ⚠️ differs |
| Metrics such as cyclomatic complexity | CC is the basis of the erosion metric | ✅ confirmed |
| Saturation very low: GPT-5.5 15%, Astra 16.3% | Paper v2 best strict = 14.8% (model not named in our extract); the 15%/16.3% figures come from Horthy's talk ("new data released today"); the live leaderboard uses a different metric (isolated solve ~24–32%) | ⚠️ differs (figures not in the paper; depends on metric and data release) |
| Python-2 idioms / `%s` formatting / exceptions vs tuples | Not in the paper body; these are talk-level anecdotes from the benchmark team's rule data | ❌ not in source (talk only) |
| Metrics unverified (landscape reliability note) | Paper is public, peer-reviewed venue listed (NeurIPS 2026 poster) | ✅ now verifiable |

## Relevance to our framework
- **Verification / quality gates:** pass rates alone hide degradation; we should track erosion-style and verbosity-style metrics per PR and per repo over time (and the repo/rules are MIT-licensed, so reusable).
- **Learning plane:** prompts alone do not fix degradation; deterministic checks in the loop plus human/agent refactoring checkpoints are needed.
- **Benchmarks:** a template for private, checkpoint-style evals of our own factory (agent extends its own previous output without conversation memory).
- **New vs. our docs:** the specific erosion and verbosity formulas; the "agents rewrite rather than add new violations" finding (duplication +96%); the 2.2× cost growth per checkpoint as codebases age.
