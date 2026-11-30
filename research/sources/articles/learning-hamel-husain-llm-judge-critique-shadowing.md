# Using LLM-as-a-Judge For Evaluation: A Complete Guide

> **Source record**
> - **ID:** S-139
> - **Author / org:** Hamel Husain (independent ML engineer and evals educator)
> - **Type:** article (personal blog post, practitioner guide)
> - **Date:** published 2024-10-29; page shows "Modified September 1, 2026" (the version read)
> - **URL:** https://hamel.dev/blog/posts/llm-judge/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded images, the interactive error-analysis walkthrough and the linked flashcard not inspected)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand, step-by-step method ("Critique Shadowing") for building an automated judge that a team can actually trust: pick **one principal domain expert**, have them make **binary pass/fail calls with written critiques** on real or synthetic examples, build an LLM judge from those critiques, and iterate on the judge's prompt until it **agrees with the expert**, measured on held-out data with true-positive and true-negative rates reported separately. The human never disappears: they re-label a representative sample periodically and whenever the model or system changes. For Q22 this is the most concrete practitioner recipe for **graduating an automated decision-maker by measured agreement with a human**, including sample-size guidance (about 100 labeled examples per failure mode; under 60 gives intervals too wide to conclude anything).

## Detailed notes
**Problem.** Teams drown in metrics and dashboards that nobody trusts. The proposed fix is a single, simple, business-aligned judgment.

**Step 1: principal domain expert.** Usually one, maybe two, people whose judgment defines success (e.g. a lawyer for legal AI; the founder in a small company). Using yourself or a convenient proxy is "a recipe for disaster"; opinions vary and consistency matters.

**Step 2: dataset.** Diverse examples structured by features, scenarios and personas; synthetic inputs fed through the real system are fine.

**Step 3: pass/fail with critiques.** Binary judgments, not 1–5 scales, at the start. The critique must explain the reasoning in enough detail to be used as a few-shot example. Make reviewing easy for the expert. Sample size: start with ~30 examples and continue until no new failure modes appear. **Validating** a judge needs more: about 100 examples per failure mode with enough pass and fail cases; below 60, confidence intervals are usually too wide.

**Step 4: fix obvious errors first** before building a judge.

**Step 5: build the judge iteratively.** Criteria emerge while grading ("criteria drift", citing Shankar et al., "Who Validates the Validators?"), so the judge prompt can only be written after seeing data. Honeycomb example: the expert (Phillip Carter) filled in a spreadsheet of query, judge critique and judge verdict with his own critique and verdict; the author tracked agreement over time and reached **>90% agreement in three iterations**. Warning: raw agreement works only on balanced data; with imbalanced classes, treat human labels as ground truth and report TPR and TNR separately. Prompts are tuned by hand; fine-tuning judges is rare. Reviewing the judge's critiques also helped the expert become more consistent.

**When to re-evaluate.** At regular intervals and whenever something material changes (e.g. a model update). After early iterations, focus sampling on errors, but keep some random sampling. The process fails when the AI is over-scoped, the process isn't followed (no principal expert, weak critiques), or alignment expectations are unrealistic; then lean more on human annotation, but you will at least know how much to trust the judge.

**Step 6: error analysis.** Classify traces by dimension, compute error rates, find root causes, fix and loop back. **Step 7:** create specialized judges only where needed.

**FAQ points relevant to Q22.**
- *Validating a judge:* treat it as a binary classifier; split expert labels into train (10–20%, few-shot examples), dev (40–45%, iterate here) and test (40–45%, frozen prompt, run once); aim for 30–50 of each label per set; never put dev/test examples into the prompt. Example of the trap: if errors occur 5% of the time, a judge that always says "pass" has 95% agreement and catches nothing.
- *Phasing out the human:* you only need a representative sample, not every example; humans cannot be removed entirely because the judge must be aligned to something; effort drops as the system improves.
- *Model updates:* re-run the whole process and measure.
- Closing argument: the real value is that the process forces people to look at their data.

## Key quotes
1. "It took us only three iterations to achieve > 90% agreement between the LLM and Phillip." (Step 5)
2. "Treat the human labels as ground truth and report the judge's True Positive Rate and True Negative Rate separately." (Step 5, note on agreement)
3. "Below 60 examples, the confidence intervals are often too wide to support a useful conclusion." (Step 3)
4. "I don't think you can eliminate humans completely, because the LLM still needs to be aligned to something" (FAQ)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: the learning loop turns human judgment into specs, then eval datasets, then deterministic guardrails | Turns expert pass/fail judgments and critiques into a labeled dataset and an LLM judge validated against it; re-validated on model changes | ✅ consistent (judge step; deterministic guardrails not covered) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** treat any AI approver or risk classifier as a **binary classifier validated against a named human** (per client: the "principal reviewer"). It may decide on its own only for categories where its held-out TPR/TNR against that human meet a bar.
- **(b) Learning criteria:** adopt **critique shadowing as the trust ramp**: the agent reviewer runs in shadow, the principal reviewer gives pass/fail plus a one-paragraph critique, critiques become the judge's examples, and agreement is tracked per category with a train/dev/test split. Use the sample-size floor (~100 labeled cases per failure mode; never conclude on fewer than ~60) before graduating a category to auto.
- **(c) Sustainable review:** after graduation, humans **label a representative sample** rather than every change, focus extra sampling on observed errors, and re-run the validation whenever the model, prompt or skill changes. This turns ongoing human review into a bounded, periodic calibration task.
