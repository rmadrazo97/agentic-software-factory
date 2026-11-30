# OpenRouter data handling: Data Processing Agreement (26 Aug 2026), "Data Collection", "Provider Logging", "Zero Data Retention", "In-Region Routing", "Input & Output Logging" docs and the Trust Center

> **Source record**
> - **ID:** S-486
> - **Author / org:** OpenRouter, Inc.
> - **Type:** platform/repository (legal agreement + official documentation) (folder: `platforms/`)
> - **Date:** DPA "Last Updated: August 26, 2026"; docs undated (ZDR page carries a "Planned update (October 27, 2026)" note); provider data-policy fields read from the Claude Opus 5.5 model page on 2026-11-30
> - **URL:** https://openrouter.ai/data-processing-agreement (+ https://openrouter.ai/docs/guides/privacy/data-collection, https://openrouter.ai/docs/guides/privacy/provider-logging, https://openrouter.ai/docs/guides/features/zdr, https://openrouter.ai/docs/guides/features/in-region-routing, https://openrouter.ai/docs/guides/features/input-output-logging, https://trust.openrouter.ai/, https://openrouter.ai/anthropic/claude-opus-5.5)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. DPA body, Schedules 1 and 2 and Exhibit A read; docs read in full (code samples skipped). The **sub-processor list itself (DPA Schedule 3) sits behind the SafeBase Trust Center's access request** and was not read; the Trust Center front page only shows SOC 2 Type 2 and a document index
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
Under the DPA the customer is controller and OpenRouter is processor; OpenRouter deletes inputs and outputs promptly after generation unless the customer opts in to logging, screens all traffic (ZDR included) for CSAM, notifies breaches within 72 hours, deletes customer data within 30 business days of a request, and signs SCCs (Ireland law). New sub-processors get 30 days' notice to subscribers, **but processing by AI Model Providers is excluded from that notice**, and model providers are not OpenRouter's subcontractors (S-485). Data policy is per endpoint, in three tiers (ZDR, Safety Retention, Retention and Training), enforceable account-wide, per model group, per guardrail or per request (`zdr`, `data_collection: "deny"`). For Claude, the first-party Anthropic endpoint is marked as retaining prompts 30 days (no training), while Bedrock, Vertex and Azure are marked as not retaining, so enforcing ZDR for the Anthropic group **removes** the Anthropic endpoint. In-region routing (EU or US base URL, Business plan and up) fails closed, but Anthropic has no EU option and account and billing data may stay in the US.

## Detailed notes

### Data Processing Agreement
- **Roles (§2.1).** Customer is Controller, OpenRouter is Processor. §2.2: the customer must review the data terms in each AI Model's terms and configure its account accordingly.
- **ZDR definition (§1.19).** No persistent storage of API payloads after the request completes, except transient in-memory processing, short-lived buffering or caching needed to complete the request, and records required by law.
- **§2.4(a).** Unless the customer opted into prompt or chat logging, OpenRouter deletes inputs and outputs "promptly following generation", except where law or malicious-use handling requires; automated risk classification may run before deletion.
- **§2.4(b).** With ZDR-only routing on, requests go only to providers marked ZDR-eligible in OpenRouter's registry; the listing reflects the provider's published or represented policy and is not a guarantee of provider compliance.
- **§5 Sub-processors.** Customer consents to the list in Schedule 3. Subscribers by email get 30 days' notice of a new sub-processor, "excluding processing by AI Model Providers"; exclusion of providers is done in account settings instead. Objection within 30 days; if OpenRouter cannot accommodate within 60 days, the customer may terminate the affected service with a pro-rata refund. OpenRouter is liable for its sub-processors.
- **Audit:** at most once a year, by an agreed independent auditor, at the customer's cost.
- **Security incidents:** notice "without undue delay" and within 72 hours.
- **Deletion (Schedule 2):** on request, deletion from datastores and backups within 30 business days.
- **Transfers (§13):** SCC Module 2, Irish law and courts; UK Addendum; Swiss modifications.
- **Updates:** 30 days' notice of material DPA changes; continued use is acceptance.
- **Exhibit A (EU-only processing):** applies only when elected in an order form or other written agreement: API payloads sent to the EU API are processed only in the EU/EEA, not used for training, and routed only to EU model providers. Account, billing, authentication, security-log and abuse metadata may still be processed outside the EU.
- **Schedule 1:** data subjects include the customer's employees, End Customers and third parties; categories include anything in inputs; no sensitive data intended.

### Data Collection and Provider Logging docs
- OpenRouter stores prompts and responses only if the customer opts in to (a) private Input & Output Logging, or (b) "OpenRouter use of inputs/outputs" for product improvement, in exchange for a 1% discount; both are off by default. Exception: content flagged as possible CSAM may be kept for review and reporting. Metadata (token counts, latency, model) is always stored.
- A small sample of prompts is categorised anonymously (by a ZDR model) for rankings.
- Training: account setting (separate for paid and free models) excludes providers that may train; per request, `provider.data_collection: "deny"`. If no provider meets the account's privacy level, the request fails rather than routing elsewhere (FAQ).
- OpenRouter has no routing rules keyed to retention periods; it shows each provider's retention and lets the customer ignore providers. If it cannot establish a provider's policy, it marks the endpoint as retaining and training.

### Zero Data Retention doc
- **Tiers.** ZDR (no routine storage), Safety Retention (provider or OpenRouter may keep any request's prompts and responses only to prevent abuse, not for training), Retention and Training.
- **Enforcement levels.** Account privacy settings, per model group, per guardrail, or per request (`provider.zdr: true`); the request flag can only add enforcement, never remove it.
- **Per model group (Anthropic, OpenAI, Google, SpaceXSI, all other).** The Anthropic toggle "Removes first-party Anthropic endpoints (Bedrock and Vertex remain available)". The OpenAI toggle removes first-party OpenAI (Azure remains).
- **Google Safety Retention** (from 18 Oct 2026): Vertex Google models may keep classifier-flagged prompts up to 90 days; they count as ZDR only if "Allow Safety Retention" is chosen. Self-serve accounts default to allowing Safety Retention; enterprise accounts default to ZDR only.
- **BYOK declaration.** A customer whose own provider contract has ZDR can declare it on its BYOK key ("My account has ZDR"); OpenRouter does not check the declaration.
- **Caching.** In-memory provider prompt caching is not treated as retention, so cached endpoints stay eligible under ZDR.
- **Scope.** ZDR covers inference routing only, not plugins or server tools (web search, etc.).
- **CSAM screening** of all traffic, ZDR included, planned from 27 Oct 2026.

### Claude endpoints' recorded data policies (model page data, 2026-11-30)
| Endpoint for `anthropic/claude-opus-5.5` | Trains | Retains prompts | Terms link |
|---|---|---|---|
| Anthropic | no | yes, 30 days | Anthropic Commercial Terms |
| Claude Platform on AWS | no | yes, 30 days | Anthropic Commercial Terms |
| Amazon Bedrock | no | no | AWS Service Terms |
| Google Vertex | no | no | Google Cloud terms |
| Azure | no | no | Microsoft AI Code of Conduct |

### In-Region Routing doc
- Business and Enterprise plans only. Send requests to `eu.openrouter.ai` (EU/EEA, UK, Switzerland) or `us.openrouter.ai`; the request is decrypted in region and routed only to in-region endpoints OpenRouter has onboarded; if none can serve it, it errors ("fails closed"). Global/cross-region deployments (Bedrock `global.` profiles, Vertex `global`) and multi-model routers are excluded.
- A guardrail's `allowed_data_regions` (`global`, `europe`, `us`) rejects requests arriving through other domains with 403 before any inference; guardrail sets intersect.
- **Outside the region:** account data, billing records, authentication data, security logs and abuse-monitoring metadata may be stored or processed in the US; BYOK deployment region and observability destinations are the customer's responsibility.
- Not available on regional domains: most web search, web fetch, several server tools, non-native PDF engines in the EU, the Batch API, and routers.
- **Anthropic:** one global API host; residency comes from declaring a BYOK Anthropic key as United States, which makes OpenRouter add `inference_geo: "us"` (Claude 4.6 and later), billed at Anthropic's US-only rate. "No EU option": an Anthropic key cannot serve `eu.openrouter.ai`.

### Input & Output Logging doc
- Beta, opt-in, per workspace with key include/exclude filters. Stored in an isolated Google Cloud Storage project, retained "for a minimum of 3 months" and possibly longer unless deletion is requested. Org admins can read every request's content.

### Trust Center
- SOC 2 Type 2 listed; pentest report, sub-processor list, cyber insurance and DPA behind an access request.

## Key quotes
1. DPA §5.2: "excluding processing by AI Model Providers"
2. DPA §2.4(b): "it does not constitute OpenRouter's guarantee of AI Model Provider compliance"
3. ZDR doc, model-group table (Anthropic row): "Removes first-party Anthropic endpoints (Bedrock and Vertex remain available)"
4. In-Region Routing doc: "In-region routing fails closed: OpenRouter never silently routes a regional request outside the region."
5. Data Collection doc: "OpenRouter has never sold or licensed prompt data."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Sub-processor lists: "the provider if theirs" ([compliance](../../../docs/compliance/README.md)) | OpenRouter is a processor with its own list; model providers are outside its sub-processor notice and are not its subcontractors | ⚠️ an OpenRouter route needs **two** rows: OpenRouter, and the pinned upstream provider |
| "Our notice window (10 business days plus 30 to object) is longer than one provider's 15 days" (compliance) | OpenRouter gives 30 days for its own sub-processors but **no** notice for a new model provider serving a model | ⚠️ the gap is closed only by pinning the upstream provider, not by notice |
| "Zero retention is never promised by default" (compliance) | ZDR is a routing filter on OpenRouter's registry, not a provider guarantee; Anthropic first-party is marked 30-day retention | ✅ consistent; the sheet should keep the provider's own retention |
| Data residency adds about 10% (S-465 via cost-a record) | OpenRouter adds `inference_geo: "us"` on a US-declared Anthropic BYOK key at Anthropic's US-only rate; no EU option for Anthropic | ✅ consistent; EU Claude via OpenRouter only through Bedrock/Vertex/Azure EU endpoints |

## Relevance to our framework
Q14, compliance (sub-processors, retention), security (data paths). OpenRouter can be listed as a processor with a usable DPA (SCCs, 72-hour breach notice, deletion), but its model-provider layer is outside the notice regime, so the compliance sheet is only true if the upstream is fixed by configuration.
- **(a) Pattern:** retention and residency belong to the *endpoint*, not the model; an aggregator lets you filter endpoints by policy, and the filter is enforceable at account level so a request cannot loosen it.
- **(b) Lightest adoption:** for an OpenRouter row, set the data controls at the **account or workspace-default guardrail**, not in the request body (the harness writes the body): training off (`data_collection` deny), I/O logging and "use of inputs/outputs" off, allowed providers = the one pinned upstream, and `allowed_data_regions` where the client needs EU/US. The compliance sheet lists OpenRouter (US, gateway) plus the pinned upstream with **its** retention (e.g. Anthropic 30 days; Bedrock none). Ask for Schedule 3 via the Trust Center at onboarding; until read, mark it *(unverified)*.
- **(c) Values:** serves *safe by structure* (account-level filters fail closed; in-region fails closed) and *the client owns it* (the client is controller and holds the DPA). Strains *thin by default*: one more processor, one more US data store (metadata, billing), and a ZDR promise that rests on OpenRouter's registry rather than on the provider's contract.
