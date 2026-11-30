# Google: Gemini API Additional Terms of Service and Gemini API rate limits (usage tiers) + Google Cloud Service Specific Terms (AI/ML and Generative AI sections, reseller clauses) + Agent Platform partner-model docs for Claude

> **Source record**
> - **ID:** S-468
> - **Author / org:** Google (Google AI for Developers; Google Cloud)
> - **Type:** platform/repository (legal terms and official documentation)
> - **Date:** Gemini API Additional Terms effective 2026-03-23; Google Cloud Service Specific Terms last modified 2026-11-24; rate-limit page and partner-model pages undated (read 2026-11-30)
> - **URL:** https://ai.google.dev/gemini-api/terms (redirects to https://aistudio.google.com/docs/terms) · https://aistudio.google.com/docs/rate-limits · https://cloud.google.com/terms/service-terms · https://docs.cloud.google.com/vertex-ai/generative-ai/docs/partner-models/use-partner-models · https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/claude/use-claude · https://platform.claude.com/docs/en/build-with-claude/claude-models-on-google-cloud/google-managed
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. The Google Cloud Service Specific Terms were read in full as page text (relevant sections). The Gemini API terms, the rate-limit page and the two partner-model pages are rendered by script and were read only through a summarising fetcher, so notes on them are section-level extractions, not line-by-line reads. The Google APIs Terms of Service and the Prohibited Use Policy were not read.
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
Google offers Gemini (and partner models such as Claude) on two contract routes. The **Gemini API** (AI Studio keys) runs under the Google APIs Terms plus Additional Terms that split **Unpaid Services**, where Google may use prompts and responses to improve its products and humans may review them, from **Paid Services** (a Cloud project linked to an active billing account), where prompts and responses are not used to improve products and are logged for a limited time only for abuse detection. Users in the EEA, Switzerland and the UK may use only Paid Services. The **Google Cloud route** (Gemini Enterprise Agent Platform, formerly Vertex AI) runs under the client's Google Cloud agreement: Google does not train on Customer Data, does not keep prompts or outputs outside the customer's account longer than needed, and has a documented partner and reseller programme. Claude on Agent Platform is enabled per project in Model Garden through Cloud Marketplace terms, billed by Google Cloud, with quotas managed by Google, and Anthropic blocks "certain resellers" from enabling it. Gemini API rate limits are per project and tiered by billing history, with a "billing tier cap" from $250 (Tier 1) to $100,000+ (Tier 3).

## Detailed notes

### Gemini API Additional Terms (effective 2026-03-23; via summarising fetcher)
- Apply alongside the Google APIs Terms. Users must be 18+; API clients must not target under-18s.
- **Audience:** for developers building "for professional or business purposes", not consumer use.
- **Regions:** access only from available regions; in the EEA, Switzerland and the UK only Paid Services may be used, and Paid data terms apply there even to free use.
- **Restrictions:** no building competing models; no reverse engineering or extracting weights or data; Google APIs Terms and the Prohibited Use Policy apply; safety filters must not be bypassed and less restrictive settings may need Google's approval; no clinical or medical-device use.
- **Generated content:** Google claims no ownership, may generate similar content for others; the developer is responsible for its use, including of code.
- **Unpaid Services** (AI Studio and free API quota): Google may use content to provide, improve and develop products and ML technologies; human reviewers may read inputs and outputs after they are disconnected from the account, key and project; users are told not to submit sensitive, confidential or personal information.
- **Paid Services:** the Gemini API is "Paid" only when accessed through a Cloud project with an active Cloud Billing account. Google does not use prompts or responses to improve products, processes them under the Data Processing Addendum, and logs them for a limited time solely for abuse detection, safety, security and legal obligations. Payment runs through Cloud Billing; price changes generally take effect 30 days after posting.
- **Agentic services** (including the Computer Use API): the developer is solely responsible for fitness, for authorising access to data and systems, and for supervising production use, and must not automatically bypass requests for human confirmation.
- Grounding with Google Search results may be shown only in an app you own and operate, to the user who asked; no reselling or training on them.
- The fetcher reported no clause on indemnity, API-key transfer, multiple projects or resale of the service itself in these Additional Terms (those may sit in the Google APIs Terms, not read).

### Gemini API rate limits (via summarising fetcher)
- Measured in RPM, input TPM and RPD; applied **per project, not per API key**; RPD resets at midnight Pacific.
- **Tiers:** Free (active project); Tier 1 (linked active billing account; billing tier cap $250); Tier 2 ($100 paid and 3 days since first payment; cap $2,000); Tier 3 ($1,000 paid and 30 days; cap $20,000 to $100,000+). Tier 2 and 3 count cumulative Google Cloud spend on the linked billing account. Upgrades are automatic but can be denied.
- **Spend-based limits** over a rolling 10 minutes: Tier 1 $10, Tiers 2 and 3 $200; exceeding returns 429 `RESOURCE_EXHAUSTED`.

### Google Cloud Service Specific Terms (last modified 2026-11-24; read in full)
- **Use restrictions for AI/ML services:** no using a service or its output to develop a similar or competing product (not applicable to Agent Platform when no Google pre-trained model is used); no using output to replace or build models similar to a Google model; no reverse engineering.
- **Training restriction:** Google will not train or fine-tune on Customer Data without permission or instruction.
- **Generative AI Services:** Generated Output is Customer Data and Google asserts no ownership; the Prohibited Use Policy is incorporated into the AUP; no services directed at under-18s; no clinical use. Prompts and output are not stored outside the customer's account longer than needed to generate the output, absent permission. Output indemnity covers unmodified output of listed paid services that use Google models (excluded if filters or citations are disabled or disregarded), so it does not cover partner models such as Claude.
- **Separate offerings and third-party agents:** governed by their own terms; Google's indemnities do not apply to them.
- **Resellers:** the terms define how they apply when an agreement "authorizes you to resell or supply Google Cloud Platform under a Google Cloud partner or reseller program" (the partner becomes the "Customer"; "Partner Customers" are those it resells to), and point customers of unaffiliated resellers to a "Resold Customers" section. A Partner-Specific section lets Google log prompts of a partner's customers when automated safety tools detect possible abuse.
- **Third-Party Enterprise Models** (Gemini Enterprise, Antigravity for Enterprise and similar admin-enabled services, not the Agent Platform API): use of Anthropic models must follow Anthropic's Usage Policy, Supported Regions Policy and Service Specific Terms; use of OpenAI models must follow OpenAI's policies; usage counts as Marketplace purchases toward commitment drawdown.

### Claude on Agent Platform (partner-model pages; via summarising fetcher)
- Claude and other partner models are a managed, serverless API on Agent Platform endpoints. Enabled from the Model Garden model card; a person with the Consumer Procurement Entitlement Manager role can enable them; callers need `roles/aiplatform.user`. Marketplace enablement inside Assured Workloads may need exceptions.
- Customer data handling falls under Google's Cloud Data Processing Addendum; the page states prompts and responses are not shared with third parties.
- Quotas are managed by Google per model, endpoint type and location (newer Claude models share a "lineage" quota); increases through the Google Cloud console.
- "Anthropic enforces policies that prohibit certain resellers from reselling their products": a billing account managed by a prohibited reseller cannot accept the terms or enable Claude.
- Anthropic recommends enabling 30-day prompt and completion logging to record misuse. Anthropic's own page "Claude Models on Google Cloud (Google managed)" (read in full) adds that Google manages rate limits and quotas, invoices the usage and governs data handling for this route; that Google sets lifecycle dates for Claude on its platform; and that multi-region and regional endpoints cost 10% more than global. Anthropic also offers a separate "Claude Models on Google Cloud (Anthropic managed)" route, where workspaces in one project do not limit who can reach resources (S-465).

## Key quotes
1. "Google will not use Customer Data to train or fine-tune any AI/ML models without Customer's prior permission or instruction." (Google Cloud Service Specific Terms, Training Restriction)
2. "Absent Customer’s prior permission or instruction, Google will not store outside Customer’s Account (i) Customer Data prompted to a Generative AI Service for longer than is reasonably necessary to create the Generated Output, or (ii) the Generated Output." (Service Specific Terms, Generative AI Services (h))
3. "Do not submit sensitive, confidential, or personal information to the Unpaid Services." (Gemini API Additional Terms, Unpaid Services; as returned by the fetcher)
4. "Rate limits are applied per project, not per API key." (Gemini API rate limits; as returned by the fetcher)
5. "Anthropic enforces policies that prohibit certain resellers from reselling their products." (Agent Platform partner-model docs; as returned by the fetcher)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Compliance: "Commercial terms only, never a consumer seat"; sources say these terms bar training on client content | For Gemini the line is paid vs unpaid, not business vs consumer: a free-quota Gemini API key may be used for training and human review | ⚠️ the rule must say "paid tier (billing linked)" for Google, not only "commercial terms" |
| S-358: Google keeps a list of generative-AI indemnified services | Output indemnity covers unmodified output of listed paid services using Google models; partner models and separate offerings excluded | ✅ consistent; adds that Claude on Agent Platform gets no Google output indemnity |
| ADR-0002: Bedrock/Vertex/Azure as model-gateway implementations | Claude on Agent Platform is enabled per client project, billed by Google, quota by Google, data under the client's Cloud DPA | ✅ a client-held route exists that keeps the contract in the client's Google Cloud agreement |

## Relevance to our framework
- **(a) Pattern:** the "keep the contract in the client's cloud" route. The client enables the model in its own Google Cloud project; billing, quotas, IAM, data processing terms and residency all follow the client's existing cloud agreement, and model-provider policies (Anthropic's usage and regions policies) still apply on top. For Gemini direct, the deciding switch is billing: only a billing-linked project gets the no-training data terms.
- **(b) Lightest adoption:** the model map's provider entry for a Google client names the client's project, location (global, `us`/`eu` multi-region, or a region) and model ID; the run proxy authenticates with a client-issued service identity holding `roles/aiplatform.user` only. Add one onboarding check: "billing linked; no free-quota keys", and record in the compliance sheet that Google's output indemnity does not cover Claude. We do not become a Google Cloud reseller; if a client buys cloud through a reseller, check before onboarding that the reseller is not blocked for Claude.
- **(c) Values:** serves **9 The client owns it** and **3 Seams, not vendors** (the same Claude model reachable through the client's cloud by changing configuration), and **5 Safe by structure** (client IAM decides who can call; no key of ours). Strains **1 Thin by default** slightly: a second auth adapter (Google service identity instead of an API key) at the proxy, justified only when a named client wants the Google route.
