# OpenRouter routing docs: "Provider Routing", "Model Fallbacks", "Latest Model Resolution", "Auto Exacto", "How OpenRouter Routes Traffic Between Providers", "Prompt Caching", "Response Caching" and "Presets" (+ Claude endpoint list from the models API)

> **Source record**
> - **ID:** S-487
> - **Author / org:** OpenRouter
> - **Type:** platform/repository (official documentation) (folder: `platforms/`)
> - **Date:** living docs, undated; endpoint and price data from `GET /api/v1/models/anthropic/claude-opus-5.5/endpoints` and `.../claude-sonnet-5.5/endpoints` on 2026-11-30
> - **URL:** https://openrouter.ai/docs/guides/routing/provider-selection (+ https://openrouter.ai/docs/guides/routing/model-fallbacks, https://openrouter.ai/docs/guides/features/latest-resolution, https://openrouter.ai/docs/guides/routing/auto-exacto, https://openrouter.ai/docs/guides/providers/traffic-routing, https://openrouter.ai/docs/guides/best-practices/prompt-caching, https://openrouter.ai/docs/guides/features/response-caching, https://openrouter.ai/docs/guides/features/presets, https://openrouter.ai/api/v1/models/anthropic/claude-opus-5.5/endpoints)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full prose of each page read from the `.md` versions (code samples skipped); the Provider Routing page's dynamic "Terms of Service" provider list did not render and was not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenRouter has two separate switching mechanisms, and only one is on by default. **Provider fallback** (same model, different host) is on by default: `allow_fallbacks` defaults to `true`, default routing spreads each model's traffic across its providers by measured price, speed and reliability, and Auto Exacto reorders providers on every tool-calling request. For Claude Opus 5.5 that means five upstreams (Anthropic, Claude Platform on AWS, Bedrock, Vertex, Azure) at identical list prices but different terms and retention. **Model fallback** (a different model) happens only if the caller sends a `models`/`fallbacks` list, uses a `~author/family-latest` alias, or calls a router; a concrete model slug never changes model silently. To make a lane fully fixed, pin the model slug, set `provider.only` (or `order`) with `allow_fallbacks: false`, or enforce allowed providers at account or guardrail level, which also works for harnesses like Claude Code that cannot send a `provider` object. Anthropic prompt caching passes through unchanged ($0.20 read, $5 write per million on Opus 5.5) with sticky routing; response caching is opt-in and key-scoped.

## Detailed notes

### Provider routing (`provider` object on Responses, Chat Completions and Messages)
- **Fields:** `order` (provider slugs to try in order), `allow_fallbacks` (default `true`), `require_parameters` (default `false`), `data_collection` (`allow` default / `deny`), `zdr`, `enforce_distillable_text`, `only`, `ignore`, `quantizations`, `sort` (price, throughput, latency; with `partition`), `preferred_min_throughput`, `preferred_max_latency`, `max_price`.
- **Default routing:** for each model, compares providers by effective (cache-adjusted) price, throughput, time to first token, 429 rate, reliability and tool-call quality, from recent production traffic; each request picks a provider at random weighted by traffic shares; a failed request is retried on the remaining providers; conversations stay on one provider while its prompt cache is warm. Bypassed by `sort`, `order`, `:floor`/`:nitro`, or using one's own provider key.
- **Disabling fallbacks:** `allow_fallbacks: false` with `order` limits the request to the listed providers (plus the organisation's private endpoints); without `order` it keeps only the top-ranked endpoint.
- **`only`:** allowlist for the request; if two or more remain, default routing picks among them. **Account-wide allowed providers** (privacy settings) act as a ceiling; request `only` narrows within it; no match returns 404.
- **`max_price`:** filter providers by $/M prompt and completion price ceilings.
- **Anthropic beta headers:** `x-anthropic-beta` values are forwarded only if on OpenRouter's per-provider allowlist (direct Anthropic gets the longest list; Bedrock and Vertex fewer); prompt caching and extended context are enabled automatically by model capability; strict tool use needs the structured-outputs beta header or `strict` is stripped.
- The page closes with a per-provider terms list and the line that users "may not violate the terms of service or policies of third-party providers".

### Model fallbacks
- The `models` array (or `fallbacks`, max 3 entries, on the Anthropic Messages endpoint `/api/v1/messages`) names models to try in order. By default any error triggers the next model: context-length validation errors, moderation flags, rate limits, downtime. Billing uses the model that finally answered, named in the response's `model` field.
- Without a `models`/`fallbacks` list there is no model fallback.

### Latest Model Resolution
- `~author/family-latest` slugs (e.g. `~anthropic/claude-sonnet-latest`) resolve to the newest model in the family and retarget automatically when a new version ships; unsupported reasoning settings are remapped instead of rejected (e.g. `effort: "none"` raised to the lowest supported effort). The docs advise a concrete slug for reproducibility; concrete slugs keep strict validation. The response `model` field reports the concrete model used.
- Models API rows show a dated permaslug (e.g. `anthropic/claude-opus-5.5-20260921`); whether requests accept the permaslug was not checked.

### Auto Exacto
- Runs by default on every request that includes tools: reorders the model's providers by throughput, tool-call error rate and OpenRouter's own benchmark runs (GPQA Diamond, Tau2-Bench Airline; 32-day rolling window; endpoints more than 2σ below a baseline are deprioritised).
- It can move a session off its sticky provider and cause cache misses mid-loop. Opt out with `sort: "price"`, the `:floor` variant, or a default price sort in account settings.

### Traffic routing explainer
- Endpoints inside a "competitive edge" of adjusted price vs speed get most traffic; others get a small exploration share; a breaker pauses endpoints much worse than peers; 429 bursts briefly lower share.

### Claude endpoints (models API, 2026-11-30)
- `anthropic/claude-opus-5.5`: Amazon Bedrock, Azure (global), Google Vertex (global), Claude Platform on AWS, Anthropic, plus `anthropic/fast`. All standard endpoints at **$4 / $20 per M** input/output, **$0.20** cache read, **$5** cache write; `anthropic/fast` at $8 / $40. 1M context on all.
- `anthropic/claude-sonnet-5.5`: same five providers at $2 / $10, $0.10 read, $2.50 write.
- These per-token prices equal the Anthropic list prices recorded in the cost-a record (Opus 5.5 $4 input / $5 5-min cache write / $0.20 cache read / $20 output). OpenRouter's fee is charged on credit purchase, not per token (S-488).

### Prompt caching
- Anthropic: `cache_control` per block (max 4 breakpoints) or top-level automatic caching; 5-minute (1.25x write) or 1-hour (2x write) TTL; reads 0.1x. Works across Anthropic, Bedrock, Vertex and Azure providers. Minimum cacheable length 512 tokens for Opus 5.5 / Sonnet 5.5 / Haiku 5.5.
- **Sticky routing:** after a cached request, later requests for the same model and conversation go to the same provider (60 minutes of inactivity expiry); keyed by a hash of the first system and first non-system message, or by `session_id` / `x-session-id` / `prompt_cache_key`. Not used when `provider.order` is set (the explicit order wins).
- A **cancelled stream** usually loses the cache discount: the prompt is billed at the uncached rate because the provider's final usage never arrives.
- Usage reports `cached_tokens` and `cache_write_tokens`; a `cache_discount` field shows savings.

### Response caching
- Opt-in only: per request with the `X-OpenRouter-Cache` header, or for all requests via a preset (`cache_enabled`, TTL 1 to 86,400 s, default 300). A hit returns the stored response with zero billed usage. Identity of a request = API key + model + endpoint type + streaming mode + full body. Cache is scoped to one API key; responses are returned verbatim regardless of temperature.

### Presets
- Named server-side configurations (model or model array with fallbacks, provider routing, system prompt, parameters, tools) referenced as `@preset/slug` in the `model` field or a `preset` field; changes apply without code deploys.

## Key quotes
1. Provider Routing table: `allow_fallbacks` default `true`, "Whether to allow backup providers when the primary is unavailable."
2. Model Fallbacks: "By default, any error can trigger the use of a fallback model"
3. Latest Model Resolution: "`~latest` slugs trade exactness for continuity."
4. Response Caching: "Different API keys, even under the same account or organization, do not share cache."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "Routing is fixed: one tier, one model ID, no router, no fallback" ([cost](../../../docs/cost/README.md)) | A concrete slug never changes model; but provider fallback (different host, different terms) is on by default and Auto Exacto reorders hosts for tool calls | ⚠️ on OpenRouter "no fallback" needs a provider pin too, not only a model ID |
| "a gateway maps each tier to one ID [S-418]" (cost) | OpenRouter's slug is one model; `~latest` aliases, presets with model arrays, and routers are the ways a tier could drift | ✅ holds if the model map forbids `~`, `@preset/` and `openrouter/*` targets |
| "A gateway's response or semantic cache is forbidden" (cost) | Response caching is off unless a header or preset turns it on; cache is per key | ✅ satisfiable; a checklist line suffices, plus one dedicated key per factory |
| Prompt caching "stays on as the harness ships it" (cost) | `cache_control` passes through to Anthropic and cloud hosts at the same multipliers; sticky routing keeps the provider | ✅ confirmed; pinning the provider also protects the cache |
| Prices are per model ID in `prices` (cost) | Same per-token price on all five Claude hosts | ✅ one price row per model ID still works on OpenRouter |

## Relevance to our framework
Q14, cost (no silent fallback), security invariant 6 (no fallback to other terms), compliance. The key question in the brief, "how to turn fallbacks off so a lane never silently switches model", has a two-part answer: model switches need opt-in (so a concrete slug suffices), but **provider** switches are on by default and change the terms and retention that apply.
- **(a) Pattern:** pin at two levels: the model (concrete slug, no alias, no array, no router) and the upstream host (one provider, fallbacks off). Put the host pin in account/guardrail policy so it holds even when the harness cannot send routing fields.
- **(b) Lightest adoption:** an OpenRouter adapter row in the model map is `tier → concrete slug` (no `~`, no `@preset/`, no `openrouter/*`), and the onboarding checklist sets, on the client's OpenRouter workspace default guardrail, provider allowlist = the one upstream on the compliance sheet and model allowlist = the slugs in the model map. Where the proxy can edit bodies, it also adds `provider: {only: [<upstream>], allow_fallbacks: false}`; Claude Code lanes rely on the guardrail alone. Keep the existing rule that at an upstream outage runs queue (security 6) rather than fail over; this is exactly what `allow_fallbacks: false` gives. Response caching never enabled (checklist line).
- **(c) Values:** serves *safe by structure* (account-level allowlists cannot be loosened by a request) and *seams, not vendors* (the pin is configuration). Strains *autonomy inside bounds* slightly: with one host and no fallback, an upstream outage stops lanes, the price of keeping one set of terms. Default routing would serve *protect human attention* (fewer stalled runs) but breaks the compliance sheet, so it is refused.
