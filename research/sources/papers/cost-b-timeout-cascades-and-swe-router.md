# Reducing Inference Cost of Coding Agents with Timeout Cascades (+ "SWE-Router: Routing in Multi-turn Agentic Software Engineering Tasks")

> **Source record**
> - **ID:** S-417
> - **Author / org:** Timeout Cascades: Boxi Zhou, German Sviridov, Dmitrii Ustiugov, Haris Javaid. SWE-Router: Seongho Son, Sangwoong Yoon, Jiahua Tang, Shuhan Wang, Lorenz Wolf, Ilija Bogunovic
> - **Type:** paper (folder: `papers/`)
> - **Date:** Timeout Cascades arXiv v1 2026-11-18. SWE-Router arXiv v1 2026-06-30
> - **URL:** https://arxiv.org/abs/2611.24324 (HTML: https://arxiv.org/html/2611.24324) · https://arxiv.org/abs/2607.00053 (HTML: https://arxiv.org/html/2607.00053)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both read in HTML through a summarising fetcher; SWE-Router's headline cost savings are only shown as curves, not numbers
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted; arXiv default licence)

## Summary
Two coding-agent studies of *escalation* rather than up-front routing. **Timeout Cascades** runs a small open-weight model first under a time limit and restarts the task on a large model if the small one times out, produces no patch, or fails tests; on SWE-bench Verified this keeps (slightly exceeds) the large model's resolve rate, saves 16.4% of GPU-hours overall and 33.5% on easy tasks, and almost equals an oracle router built from ground-truth difficulty labels. **SWE-Router** lets the cheap model run a few turns and trains a 7B value head on the partial trajectory to decide whether to continue or escalate, beating prompt-only routers by 12–15 pp of routing AUC. Both conclude that the task text alone is a poor signal for difficulty; what the agent sees while working is a better one.

## Detailed notes

### Timeout Cascades
- **Setup.** mini-swe-agent with a fixed prompt and tools; limits of 250 steps and 2 hours per task; SWE-bench Verified (500 tasks); vLLM on AMD MI300X. 36 open-weight models released mid-2024 to Q1 2026 evaluated; small models are closing the gap.
- **Where the gap is.** Small (GLM-4.7-Flash, 30B) vs large (GLM-4.7, 355B) resolve rates by human-estimated difficulty: easy 62% vs 77%, medium 36% vs 68%, hard 2% vs 36%. Easy is 38.8% of tasks, medium 52.2%, hard 9.0%.
- **Cascade.** Every task starts on the small model with a timeout (swept 0–120 min). Escalate on timeout, empty patch, syntax error or failing tests. The large model cold-restarts from the original task.
- **Results.** Large-only 71.2%; cascade 73.4%; oracle difficulty router 73.4%. GPU-hours: cascade 2585 → 2160 (−16.4%) at 120 min; easy tasks 821 → 546 (−33.5%); oracle router −17.9%. No learned classifier was trained; the oracle is an upper bound.
- **Cost of the cascade.** Wall-clock time rises: large-only averages 41.6 min per task, the cascade 65.5 min (30-min timeout) to 84.5 min (120-min timeout).
- **Limitations.** One run per model-task pair (so the +2.2 pp is tentative); one model pair, one benchmark; trace-driven simulation; cold restart ignores reusable partial work; GPU-hours not amortised.

### SWE-Router
- **Argument.** Task descriptions cannot separate a one-line fix from a large refactor that reads the same. Let the weak model explore for K turns, then decide.
- **Setup.** mini-SWE-agent, 75-step budget. Weak models gpt-5-mini or deepseek-v3.2; strong model gemini-3-pro-preview. Router: Qwen2.5-Coder-7B-Instruct with a LoRA-tuned two-class head over the task plus K turns of thoughts, actions and observations (K = 1–4; K = 0 is the prompt-only baseline). If the head predicts success the weak model continues, otherwise the strong model restarts from the prompt.
- **Results.** Route-AUC 0.780 at K = 2 vs 0.555 prompt-only (+15.3 pp) with deepseek-v3.2; about +12 pp over the best baseline with gpt-5-mini. The authors say it keeps most of the strong model's performance at much lower cost; the abstract gives no percentage. Releases a multi-LLM trajectory dataset.
- **Limitations.** Does not beat baselines on the SWE-Smith test split (repository-level distribution shift); 100-instance held-out slice; assumes constant per-model cost; notes trajectory routing could be used to dodge safety-focused frontier models.

## Key quotes
1. Timeout Cascades: "the cascade preserves the large-model-only resolve rate"
2. Timeout Cascades: "Hence, building complex learned task routing infrastructure may be overkill."
3. SWE-Router abstract: "routing every task to a frontier model is wasteful when many issues admit cheap fixes."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Runner `limits: {maxTurns, maxBudgetUsd, timeoutMinutes}` cap every run ([factory-as-code](../../../docs/factory-as-code/README.md)) | The cascade trigger is exactly a time limit plus fixed checks (patch exists, compiles, tests pass) | ✅ consistent: the limits we already have are the escalation signal |

## Relevance to our framework
Execution plane, runtime, Q31. The only routing pattern with coding-agent evidence of savings *without* quality loss is a **fixed-rule cascade**: cheap tier first, escalate on time or check failure. It trades cost for wall-clock time (roughly 1.6–2x slower per task), which suits unattended lanes (autonomous development, AMS) and not interactive human-hours sessions.
- **(a) Pattern:** timeout/check-failure cascade between two pinned tiers; learned escalation only if the factory later has trajectory data.
- **(b) Lightest adoption:** not in v1 core. When a client asks for lower spend on an autonomous lane, add one optional Lane setting such as `escalate: {to: <runner>, on: [limit, checksFailed]}` where a run that hits its Runner `limits` or fails checks is re-queued once on the second runner from a clean sandbox. Both runners are pinned and scored by `replay`; no classifier.
- **(c) Values:** serves *autonomy inside bounds* and *safe by structure* (fixed checks, not a model, decide escalation) and *seams, not vendors* (two tiers). Strains *thin by default* (a new Lane field), so it waits for a named client need; and it slows feedback, so it should stay off for lane C.
