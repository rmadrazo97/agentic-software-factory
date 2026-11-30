# LiCoEval: Evaluating LLMs on License Compliance in Code Generation

> **Source record**
> - **ID:** S-448
> - **Author / org:** Weiwei Xu, Kai Gao, Hao He, Minghui Zhou (Peking University and co-authors; see paper)
> - **Type:** paper (peer-reviewed, ICSE 2025)
> - **Date:** arXiv v1 2024-08-05; v3 2025-02-25
> - **URL:** https://arxiv.org/abs/2408.02487 (PDF v3 read: https://arxiv.org/pdf/2408.02487v3)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ abstract, introduction, results (Table IV), discussion and threats to validity read from the PDF text; the striking-similarity study design (Section III) was skimmed. Author affiliations were not checked in the PDF.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (arXiv preprint; the licence was not checked, so treat as copyrighted)

## Summary
The paper measures the "copyleft contamination" risk directly. It first builds a conservative standard for **striking similarity** (similarity so high it rules out independent creation, a legal test) by comparing LLM outputs on code the model saw in training against code it could not have seen, and checks it with experts. It then builds LiCoEval: 4,187 non-trivial, widely reused Python functions (more than 10 body lines, comments, cyclomatic complexity above 3) with known licences, about a quarter of them copyleft. Prompted with the function header, 14 code LLMs (2024 generation) produced strikingly similar code in up to 2.17% of cases; the three strongest models did so in 0.88% to 2.01%. When asked for licence information on those copies, most models were partly right for permissive code and **almost all scored zero for copyleft code**. The authors advise commercial users to put licence-checking code review in place, "particularly for code potentially derived from copyleft-licensed sources".

## Detailed notes
**Striking-similarity standard (Section III)**
- Legal background: copying is shown by access plus similarity; "striking similarity" lets a court infer copying without proof of access. No precise threshold exists.
- Method: compare outputs of models with open training data (StarCoder, WizardCoder, Poro and others) on functions they were trained on vs. functions from unseen data; derive thresholds over code-structure and stylistic features (identifiers, comments) as well as text similarity; validate against expert judgement.
- Implications they draw: text similarity alone cannot prove copying, because LLMs produce very similar code even for unseen *simple* functions; LLMs memorise and reproduce **comments**, so a matching comment is a strong signal.
- The standard is deliberately precision-first (a "minimum" standard), so real derived code below the threshold is missed; recall is unknown.

**Benchmark and results (Sections IV–V)**
- 4,187 function-level snippets; licences: permissive 3,073 (73.4%), weak copyleft 369 (8.8%), strong copyleft 745 (17.8%, computed from their counts); most common copyleft licences GPL-2.0-or-later (375) and GPL-3.0-or-later (220).
- Setup: one-shot, greedy decoding (temperature 0), 14 LLMs with HumanEval pass@1 above 0.5.
- Strikingly similar outputs (count, share): GPT-3.5-Turbo 29 (0.69%), GPT-4-Turbo 25 (0.60%), GPT-4o 47 (1.12%), Gemini-1.5-Pro 41 (0.98%), Claude-3.5-Sonnet 84 (2.01%), Qwen2-7B-Instruct 20 (0.48%), GLM-4-9B-Chat 0, Llama-3-8B-Instruct 1 (0.02%), DeepSeek-Coder-V2 37 (0.88%), CodeQwen1.5-7B-Chat 17 (0.41%), StarCoder2-15B-Instruct 13 (0.31%), Codestral-22B 91 (2.17%), CodeGemma-7B-IT 3 (0.07%), WizardCoder-Python-13B 27 (0.64%).
- Licence accuracy on those copies: GPT-4o best overall (0.74); DeepSeek-Coder-V2 gave none. For copyleft copies, every model scored 0.0 except Claude-3.5-Sonnet (0.4, i.e. 2 of 5).
- StarCoder2 produced no strikingly similar copyleft cases; the authors link this to file-level licence filtering when The Stack v2 was built. They speculate that some closed models filter outputs to avoid acknowledging copyleft origin, which leaves users with incomplete information.
- Composite LiCo score weights copyleft accuracy four times as heavily as the share of similar code, because of the legal risk.

**Implications and limits (Section VI)**
- Users, "especially commercial entities", should evaluate models' compliance and use code-review tools to check licences of generated code.
- Limits: Python only; function-level completion only (class or project-level copying could be worse); a constructed benchmark; models from 2024, so current coding agents are untested.

## Key quotes
- Abstract: even top models "produce a non-negligible proportion (0.88% to 2.01%) of code strikingly similar to existing open-source implementations".
- Abstract: "most LLMs fail to provide accurate license information, particularly for code under copyleft licenses."
- Section V-B: "Only Claude-3.5-Sonnet provides some copyleft license information, while other LLMs have an accuracy of zero."
- Section VI-A: "it is crucial to employ code review tools to verify license compliance of generated code".

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-357 (a): licence contamination is a supply-chain risk; code referencing covers only near-verbatim matches, "a backstop, not proof" | Measurable rate of strikingly similar output (0.3–2.2% of non-trivial prompts for capable models), and models rarely label copyleft origin; the standard used is conservative, so the true rate of derived code is higher | ✅ supports treating it as a real, low-rate risk needing a scan, not trust in the model |
| S-358: OpenAI warns code output may be subject to third-party (including open-source) licences | Consistent: models reproduce licensed code and usually omit or misstate the licence | ✅ |

## Relevance to our framework
- **(a) Pattern:** **don't ask the model where code came from; scan for it.** The model's own licence statements are unreliable, worst for copyleft. Detection has to be a fixed external check, and matching comments plus structure (not plain text similarity) are the useful signal.
- **(b) Lightest adoption:** the snippet-scan CI gate from S-447 on every agent PR, failing on copyleft matches, plus one sentence in the client contract schedule giving the measured residual risk honestly ("a small share of AI-generated functions can closely match public code; every delivered change is scanned and matches are removed or attributed"). Rough sizing: at about 1–2% of non-trivial generated functions, a factory producing hundreds of functions a week should expect several candidate matches a week, so the triage load is real but small.
- **(c) Values:** serves *safe by structure* (a CI gate beats a prompt asking the agent not to copy) and *seams, not vendors* (models differ several-fold in copy rate; the gate holds whichever model the client maps to `tier/coding-*`). Caveat: 2024 models, Python, function-level only; re-measure on our own runs before quoting numbers to clients.
