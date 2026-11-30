# OpenRouter routers: "Auto Router" and "Auto Code" docs + "Model routing benchmarks" (live leaderboard of routers vs single models)

> **Source record**
> - **ID:** S-419
> - **Author / org:** OpenRouter
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs undated; benchmark page "Last benchmark run Nov 29, 2026, 10:59 PM UTC" (live page)
> - **URL:** https://openrouter.ai/docs/guides/routing/routers/auto-router (+ https://openrouter.ai/docs/guides/routing/routers/auto-code, https://openrouter.ai/benchmarks/routers)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read; benchmark numbers checked against the downloaded HTML. The page that explains Jev Router's internals was not read
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted)

## Summary
OpenRouter, a large multi-provider gateway, now runs its own per-request routers: `openrouter/auto` for general traffic and `openrouter/auto-code` for coding agents, which pick a model *and* a reasoning effort per turn, keep sessions sticky to protect the prompt cache, and escalate on failure signals. Its public routing benchmark is the most direct evidence found on "router vs one good model" for agentic work: on all five benchmarks the best router scores **below** the best single model (by 1.5 to 18.8 points), while some routers are far cheaper per solved task. The vendor runs and publishes its own benchmark, so treat it as interested evidence.

## Detailed notes

### Auto Router and Auto Code (docs)
- **Pipeline.** (1) Narrow the pool by guardrails, zero data retention, capabilities, provider restrictions, BYOK, `allowed_models` / `excluded_models`. (2) A fast decision model rates eleven aspects of the turn in one call (task type, difficulty, whether the task just changed, speed, vision, codebase context, whether more reasoning would help). (3) A policy weighs this against live prices, cache status and benchmark results within a `cost_tier` (`low`/`medium`/`high`). (4) Normal provider routing. (5) Later turns use session signals.
- **Sessions.** `session_id` (or a message fingerprint) groups turns. The router prefers changing reasoning effort over switching models, because a model switch rebuilds the prompt cache; it switches when the task shifts or failure signals (repeated errors, failing tests) point at the model.
- **Auto Code vs Auto.** Same engine; Auto Code starts in a higher cost tier with stronger coding models, weighs speed more, penalises failures harder, and chooses by measured pass rate, speed and cost per solved task.
- **Controls.** `allowed_models` is a hard allowlist with wildcards (`anthropic/*`), exclusions win, an empty pool returns 404. Account-level defaults with a "prevent overrides" lock. `provider.max_price` caps cost. No router fee; you pay the chosen model's price.
- **Transparency.** The response's `model` field names the model used; the `X-OpenRouter-Metadata: enabled` header returns candidates, estimated costs and the reason for the pick.
- **Limits.** Global data region only; conversational input only.
- The benchmark page notes "Auto Router is now powered by Jev Router" (OpenRouter's engine; earlier Auto Router versions were not examined).

### Model routing benchmarks (live page, run of 2026-11-29)
- **Scope.** 5 benchmarks (Deep SWE 49 results, SWE Atlas QA 48, Terminal Bench 4.0 14, Tau3 Banking 49, MMMU Pro Vision 22), 6 routers (Auto, Auto Code, Fugu Max, Fugu Ultra v2, Pareto, plus "Switchyard" model-pair switching), 22 single models at several effort levels, 182 runs. Metrics: accuracy, cost/task, cost/success, time/task.
- **Best single model vs best router.**
  - Deep SWE: Gemini 4 Carbon 79.6% ($7.72/success, 68.2 min) vs Switchyard GPT-6.1-Sol + GPT-6-Luna 75.2% ($0.63/success). Pareto router 74.3% at $0.26/success, 7.5 min. Kimi K3.1 Pro single model 77.9% at $1.09/success.
  - Terminal Bench 4.0: Kimi K3.1 Pro 68.8% ($5.67/success) vs Auto Code 50.0% ($6.65/success). Claude Opus 5.5 53.1% at $35.72/success.
  - SWE Atlas QA: best single 71.8% vs best router 69.5%. Tau3 Banking: 54.6% vs 53.1%. MMMU Pro Vision: 87.0% vs 82.4%.
- **Averaged quality frontier (0–10, relative to best router per benchmark).** Gemini 4 Carbon (high) 9.9 at $4.11/task; Auto Code 9.8 at $1.64; Gemini 4 Neon (high) 9.8 at $1.34; Kimi K3.1 Pro (high) 9.6 at $0.50; Auto (Medium) 9.3 at $0.58; Pareto 8.6 at $0.16.
- **Reading.** No router beats the best single model on any benchmark. Several single models sit on or near the frontier at lower cost than the routers (e.g. Kimi K3.1 Pro high, Gemini 4 Neon high). Routers win on cost/success in some cells (Pareto on Deep SWE) and lose in others (Auto Code on Terminal Bench). The same model at different effort levels spreads widely (e.g. Claude Opus 5.5 runs from 61.1% to 70.5% on Deep SWE, $0.85 to $11.00 per success). Some runs are labelled "Failed" without explanation; Terminal Bench has only 14 results.

## Key quotes
1. Auto Code docs: "A router tuned for coding agents and harnesses that picks a model and reasoning effort for every turn"
2. Auto Code docs: "Auto Code favors a change in reasoning effort over a model switch, so it keeps your prompt cache"
3. Benchmark page: "A baseline that beats every router is capped at 10."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| The harness moves results as much as the model; public rankings do not transfer ([agents](../../../docs/agents/README.md)) | Same model, different effort setting moves Deep SWE results by about 9 pp and cost per success by about 13x | ✅ supports: effort is part of the runner pin too |
| A tier maps to one exact model ID | Auto/Auto Code change model and effort per turn, and the pool changes as models ship | ⚠️ incompatible with exact pins if used as a tier target |

## Relevance to our framework
Q31, execution plane, economics. Best available evidence that per-turn routing does not beat a well-chosen single model on agentic coding quality; its value is cost per solved task, which a well-chosen cheaper single model often matches.
- **(a) Pattern:** (1) pick one strong-and-cheap model per tier by cost per *solved* task on your own work; (2) treat reasoning effort as a second, cheaper dial than model choice; (3) keep a session on one model to keep the prompt cache.
- **(b) Lightest adoption:** no dynamic router in v1. Record effort with the model in the tier map (e.g. `tier/coding-mid` → model ID + effort) so `replay` scores the pair as pinned; report cost per merged change, not cost per run, in the replay table and FinOps views. A managed auto router is not mapped to a tier, because its model is not fixed.
- **(c) Values:** serves *thin by default* and *seams, not vendors*. A managed router strains *safe by structure* (a vendor model chooses which model sees client code), the exact-pin rule, and *the client owns it* (routing logic lives in a vendor service).
