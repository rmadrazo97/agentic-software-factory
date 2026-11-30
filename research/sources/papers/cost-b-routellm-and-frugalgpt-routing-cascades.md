# RouteLLM: Learning to Route LLMs with Preference Data (+ LMSYS blog post) and FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance

> **Source record**
> - **ID:** S-415
> - **Author / org:** RouteLLM: Isaac Ong, Amjad Almahairi, Vincent Wu, Wei-Lin Chiang, Tianhao Wu, Joseph E. Gonzalez, M Waleed Kadous, Ion Stoica (published on the LMSYS Org blog). FrugalGPT: Lingjiao Chen, Matei Zaharia, James Zou
> - **Type:** paper (folder: `papers/`)
> - **Date:** RouteLLM arXiv v1 2024-06-26, v4 2025-02-23; LMSYS blog 2024-07-01. FrugalGPT arXiv v1 2023-05-09
> - **URL:** https://arxiv.org/abs/2406.18665 (+ https://lmsys.org/blog/2024-07-01-routellm/) · https://arxiv.org/abs/2305.05176 (+ https://arxiv.org/html/2305.05176)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: RouteLLM read via abstract and the authors' blog post (not the full PDF); FrugalGPT abstract and HTML full text read
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted)

## Summary
The two papers that define the two classic families of LLM routing. **FrugalGPT** is a *cascade*: try the cheapest model first, score its answer with a small learned scorer, and escalate to the next model only if the score is below a learned threshold. **RouteLLM** is a *pre-call router*: a learned classifier looks at the prompt and picks the strong or the weak model before any call. Both report large savings (FrugalGPT up to 98% at GPT-4 quality; RouteLLM over 85% on MT Bench at 95% of GPT-4 quality), but both were measured on single-turn question answering and chat, not code or agentic tasks, and both depend on labelled data close to the production distribution.

## Detailed notes

### FrugalGPT (2023)
- **Framing.** API prices for LLMs differ by up to two orders of magnitude. Three cost levers: prompt adaptation (shorter prompts), LLM approximation (caches, fine-tuned small models) and LLM cascades.
- **Cascade mechanics.** Queries go through an ordered list of APIs, cheapest first. A small DistilBERT regression model scores each (query, answer) pair for likely correctness; if the score clears that stage's threshold the answer is returned, otherwise the next model is called. Experiments use cascades of length 3.
- **Learning.** The model list and per-stage thresholds are chosen by a constrained optimisation: maximise expected quality subject to an average cost budget. The authors call the problem mixed-integer and expensive, and prune it heuristically. Each dataset is split into train (to learn the cascade) and test.
- **Example (HEADLINES).** Budget about one-fifth of GPT-4's cost; learned cascade GPT-J → J1-L → GPT-4 with thresholds 0.96 and 0.37; about 80% cost reduction and 1.5% higher accuracy than GPT-4.
- **Results.** Cost savings to match the best single model: HEADLINES 98.3%, OVERRULING 73.3%, COQA 59.2%. Up to 4% accuracy gain at equal cost (abstract).
- **Datasets.** Finance headlines classification, legal overruling classification, passage QA. **No code generation or agentic tasks.**
- **Limitations the authors list.** Needs labelled examples; works when train and test distributions match; the learning cost only pays off on large query volumes; sometimes all models must still be called; latency, fairness, privacy not evaluated; risk-critical uses need better uncertainty estimates.

### RouteLLM (2024)
- **Framing.** Two models, one strong and expensive, one weak and cheap. A router decides per query; the goal is minimum cost at a target quality.
- **Four routers.** Similarity-weighted Elo ranking, matrix factorisation, BERT classifier, causal-LLM classifier.
- **Training data.** Chatbot Arena human preference pairs, augmented with golden-label data and LLM-judge labels. Augmentation mattered most.
- **Results (GPT-4 Turbo strong, Mixtral 8x7B weak; metric: share of GPT-4 calls needed to reach 95% of GPT-4 quality).**
  - MT Bench, Arena data only: matrix factorisation needs 26% GPT-4 calls (about 48% cheaper than a random router).
  - MT Bench, with LLM-judge augmentation: 14% GPT-4 calls (about 75% cheaper than random).
  - MMLU, Arena data only: all routers near random, because most MMLU questions are out of distribution for Arena data.
  - MMLU with about 1,500 golden-label samples: 54% GPT-4 calls (about 14% cheaper than random).
  - Headline vs always-GPT-4: over 85% cheaper on MT Bench, 45% on MMLU, 35% on GSM8K at 95% of GPT-4 quality.
- **Against commercial routers.** Matched Martian and Unify AI on MT Bench while being over 40% cheaper (authors' own comparison).
- **Transfer.** Routers reused unchanged on a different pair (Claude 3 Opus / Llama 3 8B) gave comparable MT Bench results.
- **Limits visible in the post.** Out-of-distribution collapse without augmentation; only two-model routing; transfer tested on one pair, one benchmark.

## Key quotes
1. RouteLLM blog: "routing all queries to the largest, most capable model leads to the highest-quality responses but can be expensive"
2. RouteLLM blog, on MMLU: "most MMLU questions being out-of-distribution"
3. FrugalGPT abstract: "can match the performance of the best individual LLM (e.g. GPT-4) with up to 98% cost reduction"
4. FrugalGPT abstract: "learns which combinations of LLMs to use for different queries"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet on routing; Q31 is new) | Savings figures exist only for single-turn QA/chat, with in-distribution training data | — |

## Relevance to our framework
Execution plane (runners), economics (Q31). These are the origin of the "up to 98% / 85% cheaper" numbers that vendor routers quote; neither paper tests code, multi-turn agents or tool use, and both degrade under distribution shift, which is the normal case for a new client's repo.
- **(a) Pattern:** two families: *cascade* (cheap first, escalate on a check) and *pre-call router* (classifier picks the model up front). The cascade only needs a pass/fail signal, which a factory already has (tests, CI, `factory/verify`); the router needs labelled preference data the factory does not have on day one.
- **(b) Lightest adoption:** none in v1. If a client later wants savings, a cascade expressed as two runners (`tier/coding-small` first, `tier/coding-mid` on failed checks) fits the existing Runner and `replay` design without a learned component; a learned pre-call router does not.
- **(c) Values:** a cascade serves *borrow proven parts* and *autonomy inside bounds* (fixed checks decide escalation, not a model). A learned router strains *thin by default* and *safe by structure* (a model's judgement decides which model runs) and conflicts with the exact-pin rule in [agents](../../../docs/agents/README.md) if the router itself is a moving model.
