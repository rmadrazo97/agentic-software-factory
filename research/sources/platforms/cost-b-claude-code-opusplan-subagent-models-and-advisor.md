# Claude Code model routing: "Model configuration" (aliases, `opusplan`, `fallbackModel`, `availableModels`, effort), "Subagents" (model precedence, built-in Explore/Plan), "Escalate hard decisions with the advisor tool" (+ Anthropic blog "The advisor strategy")

> **Source record**
> - **ID:** S-420
> - **Author / org:** Anthropic
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs undated (living; versions cited up to Claude Code v2.1.321); blog 2026-04-09
> - **URL:** https://code.claude.com/docs/en/model-config (+ https://code.claude.com/docs/en/sub-agents, https://code.claude.com/docs/en/advisor, https://claude.com/blog/the-advisor-strategy)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: advisor page read in full (markdown); model-config and sub-agents pages read for the routing sections (both are 110–135k characters; the rest not read); blog read via a summarising fetcher
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted)

## Summary
Claude Code's own model routing is **static and role-based**, not a per-request classifier. A session has one main model; `opusplan` uses a stronger model in plan mode and a cheaper one for execution; each subagent can name its own model; a fixed `fallbackModel` chain handles outages only; admins restrict models with an allowlist. The newest pattern is the **advisor tool**: a cheaper executor runs every turn and itself decides when to consult a stronger model (capped by `max_uses`), which Anthropic reports as raising quality *and* lowering cost versus the cheaper model alone. By default the built-in Explore subagent runs on the parent's model (or Opus), not a small model.

## Detailed notes

### Model configuration
- **Aliases.** `opus`, `sonnet`, `haiku`, `fable`, `best`, `[1m]` variants and `opusplan`. Aliases move to newer versions over time and resolve differently per provider (e.g. `sonnet` is Sonnet 5.5 on the Anthropic API, Sonnet 4.5 on Bedrock). Pinning uses a full model ID or the `ANTHROPIC_DEFAULT_*_MODEL` variables.
- **`opusplan`.** Opus in plan mode for reasoning and architecture; Sonnet for execution. With an allowlist, it uses the newest permitted Opus.
- **Default model.** Opus 5.5 on most plans and the API; Sonnet 5.5 on Microsoft Foundry; an organisation default can override.
- **Effort.** Five levels (low to max) on current models; default `medium` on the 5.5 models; can be set per subagent or skill in frontmatter; admins can cap it (`maxEffortLevel`).
- **Fallback.** `fallbackModel` (up to three) only on overload, unavailability or non-retryable server errors; auth, billing, rate-limit, request-size, transport and policy errors never switch; the switch lasts one turn; applies to subagents too. Separately, safety classifiers can move flagged cyber/bio requests to an older model (`switchModelsOnFlag` to ask first).
- **Enterprise controls.** `availableModels` allowlist (family, version prefix or full ID), `enforceAvailableModels`, `deniedModels`, exact matching; org-level model restrictions per role and org default model; Haiku cannot be disabled.

### Subagents
- **`model` field.** Alias, full ID, or `inherit`. Without it, a custom subagent runs on the parent's model.
- **Precedence.** Per-invocation `model` parameter (chosen by the main agent) → subagent definition → `CLAUDE_CODE_SUBAGENT_MODEL` → parent model. `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` forces one model on all subagents.
- **Built-ins.** Explore runs on the parent's model (on a subscription, Console or LLM gateway, when the parent is Fable it runs on the Opus model; on cloud providers it stays on Fable). Explore and Plan skip CLAUDE.md and git status "to keep research fast and inexpensive". To run exploration on a cheaper model, define a project subagent named `Explore` with `model: haiku`.

### Advisor tool
- **Mechanism.** A server-side tool: the main model sends the full conversation to a stronger advisor at decision points (before committing to an approach, on a recurring error, before declaring done) and applies its guidance. The executor decides when to call; the advisor never calls tools or writes user-facing output. Advisor output is typically 400–700 tokens (blog).
- **Pairings.** The advisor must rank at or above the main model (e.g. Haiku main + Opus advisor; Sonnet + Opus; Opus + Opus as an independent check). Subagents inherit the advisor. Allowlists apply.
- **Fit.** Long multi-step tasks where most turns are routine but plan quality decides the outcome; less value on short tasks.
- **Comparison table (docs).** Advisor = stronger model at decision points, started by the model; `opusplan` = stronger model during plan mode, started by the user; subagent `model` = for the whole delegated subtask; `/model` = from the next request on.
- **Blog numbers (Anthropic, 2026-04-09).** SWE-bench Multilingual: Sonnet + Opus advisor scored 2.7 pp higher than Sonnet alone and cost 11.9% less per agentic task. BrowseComp: Haiku + Opus advisor 41.2% vs Haiku alone 19.7%; 29% below Sonnet alone but 85% cheaper per task. No comparison against Opus throughout. `max_uses` caps calls (example: 3).
- Experimental; Anthropic API and some managed clouds only (not Bedrock, Vertex Agent Platform or Foundry).

## Key quotes
1. Model config: "Aliases point to the recommended version for your provider and update over time."
2. Model config: "Authentication, billing, rate-limit, request-size, and transport errors, and a denial by your organization's policy check, never trigger a switch."
3. Sub-agents: "By default, a subagent you define runs on the same model as the conversation that starts it."
4. Advisor blog: "The advisor never calls tools or produces user-facing output."
5. Advisor blog: "Set max_uses to cap advisor calls per request."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| A tier maps to one exact model ID; preview models are not mapped ([agents](../../../docs/agents/README.md), S-388) | Aliases move over time and differ by provider; full IDs or `ANTHROPIC_DEFAULT_*_MODEL` pin them | ✅ consistent: the runner must pass full IDs, never aliases |
| No automatic fallback; past retirement runs queue | Claude Code has an opt-in `fallbackModel` chain for outages, off unless configured; safety-flag fallback to another model is on by default for some models | ⚠️ a harness setting to pin off (`fallbackModel` unset, `switchModelsOnFlag: false`) in the runner config |

## Relevance to our framework
Execution plane (runners, agents), Q31. The leading coding-agent vendor routes by **role and phase**, set in configuration, not by a per-request classifier, and its newest cost pattern (advisor) is escalation decided by the executing model inside one run.
- **(a) Pattern:** fixed model per role (subagent frontmatter), stronger model for planning than for editing (`opusplan`), and an in-run "ask a stronger model" escalation with a hard call cap.
- **(b) Lightest adoption:** keep `tier/<name>` per Runner and let a Runner set effort; if a client wants role splits, map them to separate runners or tiers already allowed by `ceilings.models` rather than a new routing field. In harness config (Claude Code's settings shown here; other harnesses need the equivalent), pass full model IDs, leave `fallbackModel` unset and set `switchModelsOnFlag: false`, so the pin holds. Treat the advisor as a harness feature a candidate runner may enable, scored by `replay` like any other change; its tier must also be on the accepted provider.
- **(c) Values:** role-based tiers serve *seams, not vendors* and *thin by default*. The advisor serves *autonomy inside bounds* (call cap) but strains *seams, not vendors* (vendor-specific server tool) and the "one variable at a time" promotion rule (it adds a second model to a runner).
