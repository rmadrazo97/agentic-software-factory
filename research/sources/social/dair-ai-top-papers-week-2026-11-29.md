# Top AI Papers of the Week (DAIR.AI, 2026-11-29)

> **Source record**
> - **ID:** S-165
> - **Author / org:** DAIR.AI (@dair_ai)
> - **Type:** social post (X article: weekly paper digest)
> - **Date:** 2026-11-29
> - **URL:** https://x.com/dair_ai/status/2127075867671032166 (article: https://x.com/i/article/2127075276718850048)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full digest read (via api.fxtwitter.com). 🟡 The 10 underlying papers were **not** read; numbers below are DAIR's summaries.
> - **Cited in:** I-025 to I-028
> - **Agenda:** Q8, Q22, Q23
> - **Content policy:** notes only (copyrighted)

## Summary
A digest of 10 papers from the week. Five matter to us: harness-level context management (NVIDIA), harness-vs-training co-evolution (Alibaba CoEvoBench), coding-agent over-editing (Microsoft), forkable live containers (NVIDIA TimeTravelContainer), autoresearch harness design (HKUST/NVIDIA) and GPU-efficient research agents (Salesforce/Datadog ComputeWise). The rest are about model training and architecture.

## Detailed notes
1. **Model-driven context management (NVIDIA, NOOA harness):** letting the model decide when and what to compact, through a context API, beat harness-triggered summarization, most at tight budgets (32K: one model 21% → 56% on a QA benchmark; another used up to 41% fewer input tokens). Models differ a lot in how they use the API.
2. **CoEvoBench (Alibaba):** an LLM "researcher" improves a 9B model and its harness over 24 h. **Harness changes produced most gains in 4 of 5 domains.** Researchers made one good first improvement, then stalled; they often trained before testing whether it would help and **judged candidates on the same tasks they trained on**. Conclusion: current LLMs can't yet reliably improve a system recursively from its own feedback.
3. **Compositional harnesses (MIT CSAIL, RLM):** a harness that splits work so each model call sees a small, familiar input generalized to tasks 2–64× longer; training individual calls on short synthetic tasks was cheaper.
4. **Coding-agent over-editing (Microsoft, Delta Residue Attribution):** 7,660 Copilot CLI trajectories, 18 models. Extra lines are mostly tests and docs on SWE-bench Verified, code on DeepSWE. Agent code was on average as necessary as developer code, but **~11% of agent code units were unneeded** (89% of those changed behavior). **Pruning with the tests the agent can see removed most unneeded code, and 89% of pruned patches still resolved the task**; asking the agent to audit its own diff was more precise but removed less. Recommends reporting **code necessity** next to resolve rate.
5. **TimeTravelContainer (NVIDIA):** a rootless container runtime that **forks a live running container** (processes, memory, files, network) with copy-on-write; no kernel changes or root; Linux, macOS (Apple Silicon), Windows via WSL 2; remote forks. Cloning 84× faster, 31–72% less memory, agent runs 1.7–9.4× faster on design-automation flows.
6. **Memorized hallucinations (Cornell):** outcome-rewarded RL makes models memorize false facts from their own reasoning. Model-training topic.
7. **Learning from recurrence (Microsoft et al.):** looped language models improving from their own deeper outputs. Model architecture.
8. **Autoresearch harness design (HKUST, NVIDIA):** **a separate record per past attempt beat a rolling summary** (context folding best in all six settings, up to +19.2%), and **deleting lessons the agent never used helped more than merging them or turning them into standing rules**.
9. **ComputeWise (Salesforce, Datadog):** research agents spent only 52% of GPU time on needed work (22% unneeded runs, 26% idle); hints didn't fix it. **A harness where the model states what evidence it needs and judges results, while plain code dispatches the jobs**, removed over 80% of the extra time.
10. **Model Carving (Harvard, NYU):** gated sublayers removed during pretraining. Model architecture.

## Key quotes
1. "Harness changes produced most of the gains in four of the five domains." (item 2)
2. "they judged candidates on the same tasks they trained on" (item 2)
3. "Pruning with only the tests the agent can see removed most of the unneeded code, and 89% of pruned patches still resolved the task." (item 4)
4. "deleting lessons the agent never used helped more on average than merging them or turning them into standing rules" (item 8)
5. "the model states what evidence it needs and judges the results, while plain code dispatches the jobs" (item 9)

## Verification of claims in our research
| Claim in our research | What this source says | Verdict |
|---|---|---|
| Harness matters as much as the model (S-102, F-004) | Harness edits drove most gains in 4 of 5 domains (CoEvoBench) | ✅ consistent |
| Learning loop graduates lessons into rules (F-001 principle 6) | Deleting unused lessons beat turning them into standing rules | ⚠️ refines: prune before promoting |
| Factory improves itself via observers (F-001) | LLM researchers stall after one improvement and evaluate on training tasks | ⚠️ caution: need held-out evaluation and humans |

## Relevance to our framework
- **Adopt:** necessity pruning as a quality gate (item 4), model-decides/code-dispatches for compute (item 9), per-attempt records plus pruning unused lessons (item 8), held-out evaluation for any self-improvement (item 2).
- **Watch:** live-forking sandboxes for branching exploration (item 5); task decomposition into small calls (item 3) supports small PRs and stacks.
- **Not for us:** context compaction (item 1) is harness territory and we don't build a harness (ADR-0003), though it's a criterion when choosing runners. Items 6, 7 and 10 are about model training.
