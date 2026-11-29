# Reducing False Positives in Static Bug Detection with LLMs: An Empirical Study in Industry

> **Source record**
> - **ID:** S-290
> - **Author / org:** Xueying Du, Jiayi Feng, Yi Zou, Xin Peng, Yiling Lou (Fudan University); Wei Xu, Jie Ma, Wei Zhang, Sisi Liu (Tencent)
> - **Type:** paper (arXiv preprint, cs.SE)
> - **Date:** 2026-01-26 (arXiv:2601.18844v1)
> - **URL:** https://arxiv.org/abs/2601.18844 (HTML: https://arxiv.org/html/2601.18844v1)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: abstract and the first ~100,000 characters of the HTML read (setup, all RQ results, cost, lessons); the final ~10% (likely threats to validity, related work, references) not read
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
An industrial study of how noisy machine-generated findings are and how well LLMs can filter them before humans see them. At Tencent's Advertising and Marketing Services business, the in-house static analyzer's alarms for three bug types were 76% false positives in the studied dataset (over 90% counting discarded cases), and developers spend 10 to 20 minutes checking each alarm. Hybrid LLM plus static-analysis filters removed 94 to 98% of false positives while keeping 75 to 88% of the real bugs, at 2 to 110 seconds and at most about 0.12 USD per alarm. Pure prompting and older learning-based models were much worse. The paper shows both the size of the noise problem and that an LLM filter in front of humans pays off, while not reaching the recall (>90%) enterprises want, so it cannot be the only gate.

## Detailed notes
**Setting.** Tencent AMS (hundreds of components), analyzer BkCheck from the CodeCC platform (no compilation needed), alarms from September 2024 to June 2025. Dataset: 433 alarms, 328 false and 105 true positives, across Null Pointer Dereference (136), Divide-by-Zero (158) and Out-of-Bounds (139). C/C++ only. Interviews with five experienced engineers (two developers, three code reviewers).

**RQ1, how bad is the noise.** False alarms over 76% in the final dataset; over 90% when cases dropped for missing context are counted. The authors explain this as a deliberate trade-off: enterprise analyzers favour recall so no bug is missed. They cite earlier work showing CodeQL and Infer above 95% false alarms for NPD on large projects such as the Linux kernel. Manual checking takes about 10 minutes per review round, 10 to 20 minutes per alarm.

**RQ2, how well LLMs filter.** Backbones: GPT-4o, Claude-Opus-4, Qwen-3-Coder, DeepSeek-R1. Approaches: plain prompting (basic, chain-of-thought, few-shot, bug-type-augmented), hybrids that combine LLM with static analysis (LLM4SA, LLM4PFA), and learning-based baselines (Devign, ReGVD, LLMAO, LineVul, trained on their original datasets). Each query run three times with majority vote. Metrics include FPR_R, the share of false positives correctly eliminated, and recall on true bugs.
- LLM4PFA (best): accuracy 0.93 to 0.94; false positives eliminated 0.94 to 0.98; recall on true bugs 0.75 (GPT-4o) to 0.88 (Claude-Opus-4).
- LLM4SA: accuracy 0.86 to 0.92; false positives eliminated 0.84 to 0.96.
- Plain prompting: few-shot best (e.g. about 0.72 accuracy for Claude); chain-of-thought weakest.
- Learning-based baselines: poor (accuracy 0.36 to 0.44 for three of them; LineVul labels almost everything a false positive, so its 0.76 accuracy is an artefact of class imbalance).

**RQ3, cost.** 2.1 to 109.5 seconds and 0.0011 to 0.12 USD per alarm depending on model and method; open models on internal hardware have no API cost. Orders of magnitude cheaper than the 10 to 20 minutes of manual checking. The authors also say the LLM explanations shorten human validation (from about 10 to about 3 minutes), which I could not see backed by a formal measurement in the part read.

**Where filters fail.** Missed cases sit in long functions (about 96 lines longer than average), with many cascaded conditions (about 21 more), unusual syntax, pointer tricks, and deeply nested custom data structures. Best on Divide-by-Zero, worst on NPD. Outputs vary between runs, hence majority voting. Engineers expect recall above 90%, which no method reached, so human review remains.

**Limits.** One company, one business line, C/C++, three memory-safety bug types, five interviewees, dataset not released, baselines not retrained on Tencent data.

## Key quotes
1. "False alarms are not only prevalent (i.e., over 76%), but also require massive manual inspection effort" (RQ1)
2. "eliminates 94%–98% of false positives across different backbone LLMs" (RQ2, on LLM4PFA)
3. "Even the most expensive commercial model (i.e., Claude-Opus-4, 0.12$ per warning) remains negligible" (RQ3)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 4: cost-ordered verification, cheap gates first, expensive models only on candidates | Static analyzer (cheap, high recall, noisy) followed by an LLM filter (cents per alarm) before human review is cost-effective | ✅ confirmed for findings triage |
| F-001 principle 3: model review is advisory, never the only hard gate | Best LLM filter still drops 12 to 25% of real bugs; engineers want >90% recall | ✅ consistent: the filter ranks and suppresses, a human still decides on what is filtered out for high-risk classes |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** scanner agents should attach the analyzer's path/constraint evidence plus an LLM verdict with explanation; a raw alarm without the filter verdict is not admitted to the queue.
- **(b) Dedupe and noise control:** put an **LLM false-positive filter between every high-recall detector and the human queue**; expect it to remove the large majority of noise at negligible cost. Use majority voting (three runs) for stability.
- **(c) Prioritisation and budgets:** because the filter misses some real bugs, **do not delete filtered items**: keep them in a low-priority, sampled pool, and spot-check a fixed sample each period to measure the filter's miss rate per bug class (the factory's own recall metric).
- **(d) Human triage and approval:** humans see only filter-passed items, each with an explanation; for high-severity classes (memory safety, auth), filtered-out items still get periodic human sampling. Hard cases (long functions, deep conditionals) are flagged as "low confidence" and routed to a human rather than auto-dismissed.
- **(e) Routing into lanes and tiers:** filter-passed, simple, local findings with a fix and test can enter the approve-and-merge tier (F-006); low-confidence findings always go to full review; the filter may push items up to more review but never down past what deterministic checks allow (F-006 fail-closed rule).
