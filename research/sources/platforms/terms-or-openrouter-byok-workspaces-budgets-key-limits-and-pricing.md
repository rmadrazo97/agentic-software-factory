# OpenRouter account controls and pricing: "BYOK", "Workspaces", "Workspace Budgets", "Guardrails", "Spend Controls", "Capping Shared Agent Keys", "Workload Identity Federation", "Management API Keys", "Security settings", "Organization Management", the Pricing page and FAQ

> **Source record**
> - **ID:** S-488
> - **Author / org:** OpenRouter
> - **Type:** platform/repository (official documentation + pricing page) (folder: `platforms/`)
> - **Date:** living docs, undated; pricing page as served on 2026-11-30
> - **URL:** https://openrouter.ai/docs/guides/overview/auth/byok (+ https://openrouter.ai/docs/guides/features/workspaces, https://openrouter.ai/docs/guides/features/workspaces/workspace-budgets, https://openrouter.ai/docs/guides/features/guardrails, https://openrouter.ai/docs/guides/best-practices/spend-controls, https://openrouter.ai/docs/guides/best-practices/capping-shared-agent-keys, https://openrouter.ai/docs/guides/overview/auth/workload-identity-federation, https://openrouter.ai/docs/guides/overview/auth/management-api-keys, https://openrouter.ai/docs/guides/overview/auth/security-settings, https://openrouter.ai/docs/cookbook/administration/organization-management, https://openrouter.ai/pricing, https://openrouter.ai/docs/faq)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full prose read (code samples skipped); Management API Keys page read for expiry, scope and permissions sections only
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenRouter bills inference at the provider's list price and charges its fee on credit purchases: **5.5%** on Standard (pay-as-you-go, $0.80 minimum) and **8%** on Business; Enterprise fees are negotiated. **BYOK** lets the customer attach its own provider keys (Anthropic, Bedrock, Vertex, Azure and others): the provider bills the customer directly, the first **$25,000 of list-price inference a month is fee-free**, then OpenRouter charges 5% of the list price from credits. By default a BYOK key falls back to OpenRouter's shared capacity on failure; a per-key setting can forbid that, down to "never use any other provider or key for this key's models". Spend is capped by workspace budgets (pooled, any plan), guardrail budgets (per member or key) and per-key credit limits, all returning 403 at the cap; **BYOK spend is not counted unless "Include BYOK spend" is switched on**. Workspace-owned keys for agents and CI escape member budgets, so the docs prescribe a workspace budget plus a key limit. Workload Identity Federation (Business+) swaps a workload's OIDC JWT for a 15-minute OpenRouter token.

## Detailed notes

### Pricing page and FAQ (2026-11-30)
- **Plans:** Free (25+ free models, 50 requests/day), Standard pay-as-you-go (5.5% fee), Business (8% fee, self-serve upgrade, no contract or minimum), Enterprise (contract, invoicing, fee discounts).
- **No markup:** "Inference is billed at the provider's list price on every plan"; the fee applies at credit purchase, "never on individual requests". Crypto purchases 5%. No inference volume discounts.
- **Failed and fallback attempts** are not charged for model tokens ("Zero Completion Insurance"); auxiliary services may still bill.
- **Rate limits:** no plan-based limits on paid models; limits come from providers, with fallback across providers; DDoS protection may 429 extreme bursts.
- **Price changes:** OpenRouter keeps routing to a model after a price change and charges the new rate; deprecated models return 404 ("no endpoints for this model found").
- **Feature split (table):** budgets and spend controls, management API keys, admin controls, data-policy routing on Standard and above; EU/US in-region routing and Workload Identity Federation on Business and Enterprise; private endpoints an Enterprise add-on; SSO/SAML, SCIM, contractual SLAs and managed policy enforcement Enterprise only. Workspaces: 5 on Free/Standard, 1,000 on Business. DPA: via the Terms on all plans; signed copy on request on Business; customisable on Enterprise.
- **Training:** "We do not train on your data"; ZDR routing on every plan.
- Credits: may expire after one year; refunds only within 24 hours (S-485).

### BYOK
- Provider keys are stored encrypted and used for requests routed to that provider. Rate limits and costs are then those of the customer's own provider account.
- **Fee:** 5% of the OpenRouter price for the same model/provider, from credits, after a plan-dependent free allowance (Pay-as-you-go: $25,000 list-price inference per month; Enterprise custom).
- **Priority:** keys are *Prioritized* (tried before OpenRouter capacity) or *Fallback* (tried after). Default: if all keys fail or are rate-limited, OpenRouter falls back to its shared endpoints (billed to credits).
- **"Shared capacity fallback" per key, four levels:** use shared capacity (default); never for models this key covers; never for any model on this provider; **never use any other provider or key for this key's models** (`is_exclusive`): those models run only through the customer's exclusive keys and otherwise fail with 404, even if the request sets `provider.only`/`order`. An Anthropic, OpenAI or Google lab key with Models = All covers every closed-weight model from that lab, wherever hosted.
- **Data policies still apply** to BYOK endpoints (`data_collection`, ZDR), except where the customer declares on the key "My account has ZDR" (not checked by OpenRouter). Data-region declaration on OpenAI, Azure and Anthropic keys (Anthropic: Global or United States only).
- **Bedrock:** Bedrock API key or IAM credentials (`bedrock:InvokeModel`, `InvokeModelWithResponseStream`), region, and `crisScope` (`global`/`us`/`eu`/`apac`) to rewrite cross-region inference profiles. **Vertex:** service-account JSON with optional region. **Azure:** Foundry resource or per-deployment configuration.
- **Filters per key:** allowed models, allowed OpenRouter API key hashes, allowed members (up to 100 each).
- **Budgets:** BYOK spend counts toward guardrail and workspace budgets only with `include_byok_in_budgets`; it is counted at what OpenRouter would have charged, not the provider's invoice.

### Organisations and workspaces
- Organisations share one credit pool; only admins buy credits and see billing. Account-level settings: activity and logs, billing, members, management keys, **privacy** (data policies, allowed providers and models apply to all workspaces as a ceiling), preferences.
- Each workspace has its own API keys, default guardrail, BYOK keys, routing defaults, presets, plugins, observability, members and budgets. Admins can create **workspace-owned (system) keys** with no creator. Members see request metadata for all requests in their workspaces but prompt content only for their own; org admins see everything.

### Spend controls
- **Workspace budget:** pooled daily/weekly/monthly/lifetime limits (UTC resets); 403 on the next request once met; any plan; only org admins edit; alerts at chosen percentages on Business and Enterprise.
- **Guardrails:** budget, model allowlist, provider allowlist, ZDR, data regions, content filters; workspace default guardrail applies to all traffic; allowlists intersect across guardrails; budgets checked independently, first limit hit blocks. Budget attribution follows the **key creator**, not the caller.
- **Capping shared agent keys:** a workspace-owned key has no creator, so member guardrails never apply to it. Recommended: one workspace per team, a workspace budget with "Include BYOK spend", and a per-key credit limit (`limit`, `limit_reset` daily/weekly/monthly or lifetime, `include_byok_in_limit`), all available on every plan; at the limit requests fail 403 "Key limit exceeded".
- Terraform provider manages guardrails and keys; workspace budgets not yet.

### Identity and key hygiene
- **Workload Identity Federation** (Business and Enterprise): the workload posts its IdP-signed JWT to `/api/v1/oauth/token` (RFC 8693); a federation policy matches issuer, exact `aud`, `sub` or a CEL condition, and optional claim checks, and names the workspace key the token acts as. Tokens live at most 15 minutes and never longer than the JWT. Usage is attributed to the target key.
- **Management keys:** account-level admin keys; recommended to always set an expiry (fixed at creation); can be organisation- or workspace-scoped with read or read/write access.
- **Security settings:** flags keys with no spend limit, no expiry, idle 90+ days; an account-wide **maximum key lifetime** rejects requests from keys that never expire or exceed it, including existing ones; IP allowlist on Enterprise.

## Key quotes
1. BYOK: "The cost of using custom provider keys on OpenRouter is 5% of what the same model/provider would cost normally on OpenRouter"
2. BYOK: "By default, if all keys in both sections encounter a rate limit or failure, OpenRouter will fall back to using shared OpenRouter endpoints."
3. Capping Shared Agent Keys: "Because the key has no creator, the per-member guardrail budgets that cap your human users never apply to it"
4. Pricing FAQ: "Inference is billed at the provider's list price on every plan."
5. Pricing FAQ: "If the pricing changes, we will continue to route to the model and it will serve your requests."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Provider spend limits sum to `monthlyBudgetUsd`; at a provider cap runs queue as `budget` ([model-access](../../../docs/model-access/README.md), [cost](../../../docs/cost/README.md)) | Workspace budget and key limit return 403 at the cap; BYOK spend counts only if toggled on | ✅ usable as the backstop, **if** "Include BYOK spend" is on at both layers |
| "The factory's key and provider workspace are dedicated" (cost) | Workspaces isolate keys, budgets and policies; a workspace-owned key escapes member budgets | ✅ one dedicated workspace + workspace-owned key + key limit is the documented pattern |
| Credential forms: API-key header or federated token (model-access, identity) | OpenRouter offers a Bearer API key on all plans, WIF tokens (15 min) on Business+ | ✅ both forms exist |
| No model is free; unpriced fails closed (cost) | OpenRouter charges the new price after a price change, without a per-request notice | ⚠️ the `prices` row can go stale; the month-end invoice check (cost) must cover OpenRouter |
| "Mixed providers: one credential and one sheet row per provider" (model-access) | With BYOK, the proxy holds one OpenRouter key while OpenRouter holds the client's provider key(s) | ⚠️ a client provider secret now sits in a third party's store |

## Relevance to our framework
Q14, cost (caps, prices), identity (credential forms), model-access (who owns the account). OpenRouter's controls map cleanly onto the factory's cost model; the main design choice is credits vs BYOK.
- **(a) Pattern:** two billing modes with different contract shapes. *Credits:* OpenRouter's own upstream accounts serve the call; the client pays list price + 5.5% (8% on Business) and is bound to the upstream by flow-down. *BYOK:* the client's own provider account serves the call under the client's own provider contract, retention settings and tier; OpenRouter is a router and processor, free up to $25k/month of list-price inference.
- **(b) Lightest adoption:** default to BYOK with the client's Anthropic (or cloud) key set to **"Never use any other provider or key for this key's models"**, so a lane can only run on the client's own provider organisation, which keeps model-access's "the client owns the provider organisation" true. One dedicated workspace; one workspace-owned key at the run proxy with `limit` = `monthlyBudgetUsd`, `limit_reset: monthly`, `include_byok_in_limit: true`, and an expiry; workspace budget with "Include BYOK spend" as the second stop. WIF only on Business, for a client that already federates. Credits mode is a fallback for a client without its own provider account, labelled on the sheet as "provider: OpenRouter's upstream account, terms by flow-down".
- **(c) Values:** serves *the client owns it* (client's provider org via BYOK) and *safe by structure* (403 caps, max key lifetime). Strains *thin by default* (a second hop and fee for a client that could call Anthropic directly; the honest reason to use OpenRouter is one endpoint across providers, which value 3 already gets from our adapter) and *safe by structure* (the client's provider key is stored at OpenRouter).
