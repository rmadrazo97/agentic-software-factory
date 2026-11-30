# LiteLLM Router docs: "Router - Load Balancing" (strategies, fallbacks, retries, cooldowns, pre-call checks), "Auto Routing" (complexity router) and "Tag Based Routing"

> **Source record**
> - **ID:** S-418
> - **Author / org:** BerriAI (LiteLLM, open source)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living docs; Auto Routing marked beta "since v1.94.0")
> - **URL:** https://docs.litellm.ai/docs/routing (+ https://docs.litellm.ai/docs/proxy/auto_routing, https://docs.litellm.ai/docs/proxy/tag_routing)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (three pages, via a summarising fetcher); budget and timeout pages linked from them were not read
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (the site footer says MIT licence; notes kept short anyway)

## Summary
LiteLLM is the most widely used open-source LLM gateway, and its Router is the reference for "boring" routing: aliases (model groups) map to one or more deployments, a load-balancing strategy picks among deployments of the *same* model, and ordered fallbacks, retries and cooldowns handle failures. It also now ships a beta **complexity router** that scores each request with heuristics and maps it to SIMPLE / MEDIUM / COMPLEX / REASONING tiers, and **tag routing** that lets the caller's tags (team, free/paid) select deployments. The docs recommend the simplest strategy for production.

## Detailed notes

### Router basics
- **Model groups.** Each `model_list` entry is a deployment with its own provider params. Entries sharing a `model_name` form a group; callers ask for the alias and the router spreads load across the group.
- **Strategies.** `simple-shuffle` (default; weighted by `rpm`/`tpm`/`weight`, optional daily limits), `least-busy`, `usage-based-routing` (lowest TPM, needs Redis), `latency-based-routing`, `cost-based-routing` (cheapest deployment from the cost map or custom prices), custom plugins, per-group strategies, and session affinity (pin a conversation to one deployment).
- **Production advice.** Use `simple-shuffle`; usage-based routing is discouraged in production because Redis tracking adds latency.
- **Fallbacks.** Deployments carry an `order`; a failing lower order falls to the next before generic fallbacks. Separate `context_window_fallbacks` and content-policy fallbacks. Weighted failover inside a group before cross-group fallback.
- **Retries.** `num_retries`; exponential backoff on 429, immediate retry otherwise; per-error-type `RetryPolicy`; the provider SDK's own retries are set to zero to avoid multiplying.
- **Cooldowns.** Per deployment, not per group: immediate on 429, when over half of requests fail in the current minute, short on 401/404/408; default 5 s; configurable per error type.
- **Pre-call checks.** Drop deployments whose context window is too small or whose region is not allowed (e.g. EU-only).
- **Other.** Max parallel requests per deployment (fail fast with 429 instead of queueing), caching, alerting, and **traffic mirroring** (send a copy of traffic to a silent model for evaluation without affecting the response).

### Auto Routing (complexity router, beta)
- Configured as a model `auto_router/complexity_router` with a target per tier (SIMPLE, MEDIUM, COMPLEX, REASONING); a target can be one model, a random pool or a Thompson-sampled pool; plus a default model.
- The default classifier is heuristic, with no API calls: it scores the latest user ask and the system prompt on seven dimensions (token count, code presence, reasoning markers, technical terms, multi-step patterns and others). Alternatives: an LLM classifier, a "TypeSafe JEV" classifier, keyword rules, or a custom plugin. The older embedding-based semantic router is deprecated.

### Tag routing
- Deployments carry `tags`; requests send tags in `metadata.tags` or the `x-litellm-tags` header; `enable_tag_filtering: True`. A `default`-tagged deployment takes untagged traffic. Negation (`!`), required (`&`), regex on User-Agent. Use cases: free vs paid tiers; per-team deployments (Enterprise).

## Key quotes
1. Routing docs: "We recommend using `simple-shuffle` (default) for best performance in production."
2. Routing docs: "Usage-based routing is not recommended for production due to performance impacts."
3. Auto Routing docs: "One router for complexity, semantic, and adaptive routing."
4. Tag routing docs: "All untagged requests will get routed to this."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| A tier maps to one exact model ID; there is no automatic fallback ([agents](../../../docs/agents/README.md)) | LiteLLM's defaults are the opposite: groups load-balance across deployments and fall back across models automatically | ⚠️ differs: if adopted, fallbacks across *models* must be turned off; fallbacks across *deployments of the same model ID* are compatible |
| S-332 (Presidio) already mentions LiteLLM for masking | — | — |

## Relevance to our framework
Execution plane, identity (the per-sandbox proxy that holds the model key), Q31. LiteLLM is the proven open-source part for the seam between `tier/<name>` and a provider: an alias is exactly a tier, and tags can carry lane or client.
- **(a) Pattern:** alias → deployment group; reliability routing (same model, several endpoints/regions) separated from capability routing (which model).
- **(b) Lightest adoption:** if a deployment needs a gateway, use LiteLLM in the model proxy with one alias per `tier/<name>`, each alias pointing at deployments of **one exact model ID** (several regions or keys allowed), `simple-shuffle`, retries and cooldowns on, cross-model `fallbacks` off, `enable_pre_call_checks` for region (`dataBoundaries`). Tag requests with lane and run ID for spend views. Do not use `complexity_router` in v1. Traffic mirroring is a possible later shortcut for scoring a candidate tier on live prompts, but it would send client code to an unaccepted model, so `replay` stays the route.
- **(c) Values:** serves *borrow proven parts* and *seams, not vendors* (the alias is the seam). Its defaults strain *safe by structure* and the pin rule (silent cross-model fallback changes the runner), so the config must be fixed by us, not left to defaults.
