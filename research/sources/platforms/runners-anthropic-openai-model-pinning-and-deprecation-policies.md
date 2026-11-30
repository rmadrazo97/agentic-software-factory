# Model lifecycle and pinning at the two main providers: Anthropic "Model IDs and versioning" + "Model deprecations"; OpenAI "Deprecations"

> **Source record**
> - **ID:** S-388
> - **Author / org:** Anthropic (Claude Platform docs); OpenAI (API docs)
> - **Type:** platform/repository (official documentation)
> - **Date:** living documents; content as read on 2026-11-29 (latest Anthropic entry 2026-11-23; latest OpenAI notice 2026-11-18)
> - **URL:** https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions · https://platform.claude.com/docs/en/about-claude/model-deprecations · https://developers.openai.com/api/docs/deprecations (old URLs docs.claude.com/... and platform.openai.com/docs/deprecations redirect here)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (Anthropic pages read in full; OpenAI page read via a fetch tool that returned summaries and short verbatim segments, not the full raw page)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted)

## Summary
Both providers give the same contract: a model ID is a fixed snapshot, a retirement is announced ahead of time with a named replacement, and it is the customer's job to test the replacement on their own workload before the date. Anthropic guarantees that weights and configuration behind a model ID never change (from the 4.6 generation the dateless ID *is* the snapshot, not a moving alias), gives at least 60 days' notice before retiring a publicly released model, and warns that serving infrastructure (router, safety classifiers, sampling) can still shift behaviour slightly under a fixed ID. OpenAI gives at least 6 months for generally available models, 3 months for specialised and image models, and as little as 2 weeks for `preview` models, exposes a machine-readable `shutdown_date` on the Models API, and tells customers to run representative requests on both models and compare outputs, latency and cost before switching. Together these define the outer clock for any factory upgrade process: pin exact IDs, watch the retirement feed, and finish an eval-driven migration inside the notice window.

## Detailed notes

### Anthropic: Model IDs and versioning
- Every model ID identifies a pinned version; the model behind an ID stays constant for its lifetime. The guarantee covers IDs, not the convenience aliases that existed for older models.
- Format from the 4.6 generation on is dateless (`claude-{name}-{major}[-{minor}]`, e.g. `claude-opus-4-7`, `claude-sonnet-5`). The page calls out the misconception that such IDs are "evergreen pointers" to the latest version: they are not; an update ships under a new ID.
- Before 4.6, IDs carried a snapshot date (`claude-haiku-4-5-20251001`); 4.5 models also had short aliases that pointed to the latest dated snapshot of that minor version.
- Each ID (dated or dateless) has its own deprecation and retirement schedule.
- **Weights vs serving infrastructure:** weights are fixed per ID, but the request router, safety classifiers and sampling logic can change; this occasionally produces minor observable differences on an unchanged ID, and the docs name infrastructure updates as the most likely cause of unexpected drift.
- Partner platforms (Bedrock, Google-managed Vertex) use their own ID formats and set their own lifecycle dates.

### Anthropic: Model deprecations
- Lifecycle states: **Active** (supported, recommended), **Legacy** (no more updates, may be deprecated), **Deprecated** (works, not recommended, has a replacement and a retirement date), **Retired** (requests fail; Messages API returns 404 `not_found_error`).
- Notice: customers with active deployments are notified (email and docs), with at least 60 days before retirement for publicly released models. The model-status table gives every active model a "not sooner than" retirement date (current models: roughly a year out, e.g. Opus 5.5 not sooner than 2027-09-22).
- Recent cadence visible in the history: Sonnet 4.5 deprecated 2026-09-30, retired 2026-11-30 (61 days); Opus 4.5 deprecated 2026-11-23, retirement 2027-01-22; Opus 4.1 deprecated 2026-06-05, retired 2026-08-05.
- Auditing: Console Usage export gives a CSV by API key and model, to find remaining callers of a deprecated model.
- Best practices listed: check the page regularly; test with newer models well before retirement; switch to the recommended replacement as soon as possible.
- Deprecated models are flagged as likely less reliable than active ones.
- Anthropic states it has committed to long-term preservation of model weights (separate "Commitments on Model Deprecation and Preservation" page, not read here).
- API parameters can also be deprecated: `temperature`, `top_p`, `top_k` were removed in API version `2026-10-21` (400 error), i.e. a model upgrade can break request code, not only behaviour.

### OpenAI: Deprecations
- States: active, deprecated (retirement announced, still works), shutdown (no longer accepts standard API requests). "Legacy" is not a defined lifecycle state on this page.
- Minimum notice unless safety or compliance require faster: GA models at least 6 months; specialised variants and image models at least 3 months; preview models can go with much shorter notice, e.g. 2 weeks, and are not recommended for business-critical production unless you can migrate quickly.
- Monitoring in code: the List models / Retrieve model endpoints expose an optional `shutdown_date` field per model.
- Recommended migration step: run representative requests against both the current and replacement model and compare outputs, latency and cost before moving production traffic.
- Recent notices (as summarised by the fetch tool): 2026-10-01 `gpt-5.3-codex`, `gpt-5.1` and others with replacements in the GPT-6 family; 2026-10-14 dated GPT-4o / GPT-4.1 snapshots; 2026-11-05 `gpt-5.5-cyber-preview`; 2026-11-18 some EU-residency fast/priority-tier variants. A GPT-5 / o3 family deprecation takes effect 2026-12-11 (notice 2026-06-11).

## Key quotes
1. "Each Claude model ID identifies a pinned version of the model." (Anthropic, Model IDs and versioning)
2. "Anthropic does not update the weights or configuration of an existing model ID." (Anthropic, Dateless IDs are pinned snapshots)
3. "If you notice unexpected behavioral differences on a previously stable model ID, an infrastructure update is the most likely cause." (Anthropic, Model weights versus serving infrastructure)
4. "providing at least 60 days' notice before model retirement for publicly released models" (Anthropic, Model deprecations, Notifications)
5. "Compare outputs, latency, and cost before switching production traffic to the replacement." (OpenAI, Deprecations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21 (STATUS): model updates must be absorbed without regressions across clients | Providers guarantee fixed snapshots and advance notice, and put testing the replacement on the customer | ✅ confirmed (framing) |
| (implicit) pinning a model ID freezes behaviour | Weights and config are frozen; serving-infrastructure changes can still cause minor drift on the same ID (Anthropic) | ⚠️ differs: pinning removes most, not all, drift |

## Relevance to our framework
- **Pin exact IDs in factory-as-code:** every runner profile should name a full model ID (never a moving alias or "latest"), plus API version and effort level, so a profile is a reproducible model+harness configuration. Preview models only on non-critical lanes (OpenAI's 2-week rule).
- **Retirement feed as a trigger:** poll Anthropic's deprecations page and OpenAI's `shutdown_date` field; a new deprecation opens an upgrade ticket with a deadline. The binding clock is Anthropic's 60-day minimum, so the factory's upgrade eval must be runnable well inside two months.
- **Drift monitoring even when pinned:** because serving-side changes can move behaviour on a fixed ID, keep a small regression eval running on a schedule against the pinned pair, not only at upgrade time.
- **Upgrades break request code too:** parameter removals (sampling params in API 2026-10-21) mean the harness version and API version must be upgraded and tested together with the model.
- **Light for solo/SMB:** pin IDs in one config file, subscribe to the two deprecation pages, and treat the provider's own advice ("run representative requests on both, compare outputs, latency and cost") as the minimum gate.
