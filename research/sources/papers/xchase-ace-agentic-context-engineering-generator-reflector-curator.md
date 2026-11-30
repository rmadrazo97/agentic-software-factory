# Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models (ACE)

> **Source record**
> - **ID:** S-521
> - **Author / org:** Qizheng Zhang, Changran Hu, Shubhangi Upasani, Boyuan Ma, Fenglu Hong, Vamsidhar Kamanuru, Jay Rainton, Chen Wu, Mengmeng Ji, Hanchen Li, Urmish Thakker, James Zou, Kunle Olukotun (Stanford University, SambaNova Systems, UC Berkeley)
> - **Type:** paper (arXiv 2510.04618)
> - **Date:** v1 2025-10-06; v3 2026-03-29 (read)
> - **URL:** https://arxiv.org/abs/2510.04618 (+ HTML https://arxiv.org/html/2510.04618)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract, method, motivating example, main results, cost and latency, and the finance limitation read (first ~100k of ~131k characters of the HTML); the last part (later analyses and appendices) not read. Quotes and the collapse numbers checked against the HTML
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
ACE is the closest research counterpart to Chase's **curator agent** (S-517). It treats an agent's context (system prompt or memory) as an **evolving playbook** maintained by three roles: a **Generator** that does the task, a **Reflector** that critiques the trace and extracts lessons, and a **Curator** that turns lessons into small **delta entries** merged by **non-LLM logic**. It names two failure modes of letting an LLM rewrite its own context: **brevity bias** (summaries drop domain detail) and **context collapse** (a full rewrite at step 60 shrank an 18,282-token context to 122 tokens and dropped accuracy from 66.7 to 57.1, below the 63.7 no-adaptation baseline). With itemised, incremental updates it reports +10.6% on agent benchmarks and +8.6% on finance, with far lower adaptation latency and cost. Its key limit: without reliable feedback, the context absorbs spurious lessons (online, unlabeled finance accuracy fell below the base model on one task). It matters to us because it gives numbers for two of our context rules: small deltas instead of rewrites, and learning only from executed, checkable signals.

## Detailed notes

### Problem
- Adapting context instead of weights is attractive (interpretable, cheap, fast), but prior prompt optimisers and memory methods compress toward short generic instructions (brevity bias) and iterative rewriting erodes accumulated detail (context collapse).

### Method
- **Generator** produces reasoning trajectories on new queries, surfacing useful strategies and pitfalls.
- **Reflector** critiques trajectories (optionally over several refinement rounds) to extract concrete lessons, separate from curation.
- **Curator** turns lessons into compact **delta** items; **deterministic (non-LLM) logic merges** them into the context.
- Context is a list of **itemised bullets**, each with a unique ID and helpful/harmful counters plus content (a strategy, concept or failure mode). Updates are local, so deltas can be merged in parallel and only relevant bullets change.
- **Grow-and-refine:** append new bullets, update existing ones in place (counters), and **de-duplicate** by embedding similarity, either after every delta or lazily when the context window is exceeded.
- Works **offline** (optimise a system prompt on a training split) and **online** (update memory sample by sample at test time), and can run **without labels** using execution feedback (e.g. code execution results).

### Motivating example (context collapse, AppWorld)
- With a baseline that fully rewrites its context each step, the context held 18,282 tokens at step 60 with 66.7 accuracy; one step later it was 122 tokens and accuracy 57.1, below 63.7 without any adaptation.

### Results (DeepSeek-V3.1 base)
- **AppWorld** (average of normal and challenge splits): ReAct 42.4; offline ACE with labels 59.4 (+17.0); offline ACE without labels 57.2 (+14.8); online ACE 59.5 (+17.1). Offline baselines ICL 46.0, GEPA 46.4. The paper says ACE matches the top production agent on the leaderboard average and beats it on the harder challenge split with a smaller open model.
- **Finance** (FiNER and Formula): base 69.1; offline ACE with labels 81.9 (+12.8); offline without labels 77.1; online with labels 76.6; **online without labels 72.9, with FiNER falling to 67.3 (−3.4)** while Formula rose to 78.5.
- Average gains stated: +10.6% (agents), +8.6% (domain).

### Cost and latency
- AppWorld offline vs GEPA: adaptation latency −82.3% (53,898 s → 9,517 s), rollouts −75.1% (1,434 → 357).
- FiNER online vs Dynamic Cheatsheet: latency −91.5% (65,104 s → 5,503 s), token cost −83.6% ($17.7 → $2.9).
- Longer contexts are offset by KV-cache reuse (91.8% of input tokens cached in one evaluation).

### Limitations stated
- Depends on Reflector quality: a weak Reflector yields noisy or harmful context.
- Without ground-truth labels or reliable execution signals, the context can absorb spurious signals (the finance case).
- Tasks that need only short instructions (e.g. HotPotQA, Game of 24) gain little from rich contexts.

## Key quotes
1. (Abstract) "a framework that treats contexts as evolving playbooks that accumulate, refine, and organize strategies through a modular process of generation, reflection, and curation."
2. (Motivating example, context collapse) "it reflects a fundamental risk of end-to-end context rewriting with LLMs, where accumulated knowledge can be abruptly erased instead of preserved."
3. (Finance results) "its effectiveness depends on the availability of signals that allow the Reflector and Curator to make sound judgments."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: a review proposal "changes at most 20 lines"; lessons are one line in the narrowest `AGENTS.md` | Small itemised deltas beat full rewrites; full rewrites cause collapse (18,282 → 122 tokens) | ✅ supports the cap |
| Context design, Prune (I-027): lines whose paths are gone get removal proposals; zero citations shown, never acted on alone | Helpful/harmful counters per bullet; de-duplication; pruning on overflow | ✅ same idea; ours adds a human merge |
| F-006 / I-028: self-improvement judged on later items, by checks, never by the proposer | Learning without reliable feedback degrades accuracy (FiNER −3.4 below base) | ✅ supports: learn only from executed signals |

## Relevance to our framework
- **Planes:** observability and learning; control (context format).
- **Separate Curator from Generator** is the research form of Chase's "users flag, curator edits"; ACE adds that the **merge should be deterministic**, which in our factory is git plus a human merge.
- **Delta, not rewrite:** our 20-line cap and one-line lessons are the right shape; a rule worth stating in `core:context-review` is "never rewrite a file whole".
- **Signals matter:** our factory has rich, executed signals (tests, CI checks, merges, reverts), the setting where ACE works best; free-text chat corrections are the weak-signal setting where it can regress.
- **(a) Pattern:** Generator / Reflector / Curator with itemised deltas, counters and deterministic merge.
- **(b) Lightest adoption:** prose only. In `core:context-review`: propose additions and removals as line-level diffs, never full-file rewrites; tie each proposed line to an executed signal (a failed check name, a revert, a review round) from the service's numbers; leave dedupe to the reviewer. No counters or store: git blame and the service's citation counts stand in for helpful/harmful.
- **(c) Values:** serves *safe by structure* (deterministic merge, not a model's judgement), *protect human attention* (small diffs), *autonomy inside bounds*. Strains *thin by default* if we built per-line counters; we do not need to.
