# Randomized Controlled Trials for Phishing Triage Agent

> **Source record**
> - **ID:** S-515
> - **Author / org:** James Bono, Microsoft Corporation (with listed Microsoft contributors)
> - **Type:** paper (arXiv preprint, econ.GN)
> - **Date:** 2025-11-17 (v1)
> - **URL:** https://arxiv.org/abs/2511.13860 (HTML: https://arxiv.org/html/2511.13860v1)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract and the HTML full text read through a summarising fetch, with the definition of the "resolve-benign" protocol and the licence checked in the raw HTML; appendices not read closely
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (paper is CC BY 4.0; notes kept short anyway)

## Summary
The only controlled experiment we found on S-510's core move, an **agent that triages security alerts and auto-closes the ones it judges benign**. Microsoft ran an RCT with 167 professional analysts on its own Phishing Triage Agent (S-516). Analysts who saw the agent's verdicts found up to **6.5 times as many true positives per analyst minute** and raised F1 from 0.53 to 0.93. But about **83% of the gain came from the "resolve-benign" protocol** (humans review only what the agent calls malicious) rather than from the explanations, and analysts **over-trusted benign verdicts**: they missed 46% of synthetic false negatives against 17% without the agent. The paper is vendor research on a vendor product, so it is evidence of the size of the attention gain and of where the residual risk sits, not a neutral benchmark.

## Detailed notes

### Design
- 167 external professional security analysts in three arms: **Control** (N=52, random queue order), **Blind** (N=59, agent's priority ordering, no AI mention), **Aware** (N=56, agent verdict and justification shown; told the agent is about 80% accurate on malicious and 95% on non-malicious verdicts). Thirteen subjects scoring below 40% excluded.
- Each analyst triaged a 25-email queue drawn from a ground-truth corpus of real user-reported emails from Microsoft employees (11 malicious, 82 non-malicious); timed, forced choice, no backtracking; subjects could not render HTML or visit URLs.
- The product itself **resolves emails it judges non-malicious** so analysts do not see them: the paper calls this the **resolve-benign protocol** and evaluates it synthetically, because the Aware group triaged the whole queue.
- The corpus had no real agent errors, so the authors inserted **synthetic false positives and false negatives** to test trust.

### Results
- **Productivity:** up to 6.5x true positives per analyst minute under corpus ground truth (3.1x under a pessimistic counterfactual).
- **Decomposition:** about 83% of the gain from resolve-benign (queue reduction), about 17% from the verdicts and explanations (ranges 79 to 84% and 13 to 17% across scenarios).
- **Accuracy:** F1 0.53 → 0.93 (+77%); precision 0.42 → 1.00; recall 0.79 → 0.88.
- **Attention shift:** Aware analysts spent about 53% more time per malicious email and less per benign one.
- **Trust:** analysts did *not* rubber-stamp the agent's malicious verdicts (no significant difference on synthetic false positives), but were 29 points more likely to **miss synthetic false negatives (46% vs 17%, p=0.001)** and more likely to confirm agent "benign" calls. The authors use this to argue for resolve-benign (humans add little on the benign pile).
- **Limitations stated or implied:** point-in-time, pre-release product; synthetic errors; small queues; one organisation's email; results depend on the malicious base rate and agent accuracy.

## Key quotes
1. (Abstract) "agent-augmented analysts achieved up to 6.5 times as many true positives per analyst minute"
2. (Abstract) "The agent’s queue prioritization and verdict explanations were both significant drivers of efficiency."
3. (Experimental design) "We refer to the practice of only having analysts review emails the agent judged malicious as the “resolve-benign” protocol."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: "Clearly-benign signals should never bother a human" | Removing agent-judged benign items from the human queue produces most (about 83%) of the measured gain | ✅ supported on productivity |
| S-510: unclear or concerning signals loop in a human, who then catches problems | Humans checked malicious verdicts well, but when they did see benign verdicts they missed far more false negatives (46% vs 17%) | ⚠️ the risk sits in the benign pile, where nobody looks |
| F-003: review capacity is the limit; risk-tiered approvals | Queue reduction, not better explanations, drives the gain | ✅ consistent |

## Relevance to our framework
- **Coverage: partly.** Our values already say *protect human attention* (8) and *we don't rely on detection, a model's judgement or a prompt* (5). The design has no rule for an agent closing an alert as benign, because the security lane (security, Detection and response) only raises requests. S-510's lane would add that decision.
- **(a) Pattern:** agent triage with resolve-benign; humans see only "concerning" and "unclear".
- **(b) Lightest adoption that keeps value 5:** let the agent's benign verdict **lower priority, never delete the evidence**: every alert keeps a run-log row and is counted in the digest ("12 script changes, 12 judged benign, 0 raised"); a benign verdict closes nothing that a deterministic check flagged as high-risk (new script host, new `connect-src` destination, removed security header: S-514's "newly appears / deleted" cases), which always reach a person. Pair it with a periodic human sample of benign verdicts to measure the false-negative rate.
- **(c) Values:** serves *protect human attention* strongly (the measured gain); strains *safe by structure* because the closing decision is a model's. The tension table says "Autonomy vs safe: safe", so fixed checks decide what may be auto-closed, and the model only ranks.
