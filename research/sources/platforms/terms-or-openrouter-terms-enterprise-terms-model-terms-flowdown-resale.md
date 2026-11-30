# OpenRouter Terms of Service (31 Aug 2026), Enterprise Terms of Service (22 Jun 2026) and Privacy Policy: Model Terms flow-down, organisations, resale and liability

> **Source record**
> - **ID:** S-485
> - **Author / org:** OpenRouter, Inc.
> - **Type:** platform/repository (legal terms) (folder: `platforms/`)
> - **Date:** Terms of Service "Last Updated: August 31, 2026"; Enterprise Terms "Last Updated: June 22, 2026"; Privacy Policy "Last Updated: August 31, 2026"
> - **URL:** https://openrouter.ai/terms (+ https://openrouter.ai/terms-of-service-enterprise, https://openrouter.ai/privacy, https://openrouter.ai/provider/anthropic for the per-provider terms link)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. Terms of Service read in full through §19.4 (the rest of the arbitration section skimmed). Enterprise Terms and Privacy Policy read by section for licence, use restrictions, Model Terms, subcontractors, liability and Model Provider data practices; their other sections (payment mechanics, cookies, state-law notices) not read. The aggregated per-provider terms list on the docs page is rendered client-side and could not be read; the Anthropic provider page's terms link was read instead
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenRouter's self-serve Terms let an organisation use the API inside its own products for its own customers, with Admin Users configuring logging, ZDR and training settings for Authorized Users, but forbid using the service "for purposes of reselling API access to Models" or building a competing service, and forbid transferring access or creating several accounts to dodge limits. Every model carries its own **Model Terms** (for Claude via the Anthropic endpoint, the link is Anthropic's Commercial Terms), which the customer must accept and flow down to its users and customers; OpenRouter can suspend access when a provider asks, and "each Model Provider retains sole control over access to its Model". The Enterprise Terms grant a licence to use the service internally and to make it available to the customer's End Customers, but bar renting or reselling access, and say model providers are **not** OpenRouter's subcontractors. Liability on self-serve is capped at the greater of 12 months' fees or $100. For the factory, this means OpenRouter is usable for automated, multi-client lanes only when the **client** holds the OpenRouter organisation (a consultancy holding it and passing access on looks like the prohibited resale).

## Detailed notes

### Terms of Service (self-serve)
- **§1 Service.** OpenRouter is a "large language model aggregator" giving access to third-party APIs for listed Models; Models can be added or removed at any time.
- **§3.1 Accounts.** Two types: individual and organisational. An organisational account has an Admin User who invites Authorized Users; Authorized Users use the service "only ... as configured by the Admin User", including prompt logging, chat logging, zero data retention and model-training settings. The account holder is responsible for all activity.
- **§3.2 API credentials.** Customer is responsible for all activity and charges under its keys, authorised or not, except where caused by OpenRouter's breach; OpenRouter may suspend or revoke keys to protect the service.
- **§4 Payment.** Prepaid credits ($5 to $25,000 per transaction); refunds of unused credits only within 24 hours; platform fees non-refundable; credits may expire 365 days after purchase; auto-recharge optional; credits are non-transferable between accounts. §4.6: OpenRouter gives advance notice of fee changes.
- **§5 Model Terms.**
  - §5.1: by using a Model the customer agrees, and must ensure its Authorized Users **and customers** agree, to that Model's terms ("Model Terms"); the customer alone decides whether those terms permit its intended use. The clause explicitly contemplates customers that "incorporate the Service into your own products and services".
  - §5.2: flow-down: the customer must require its users and customers to follow the agreement, docs and Model Terms, and is responsible for their acts.
  - §5.3: continued use after a provider changes its Model Terms is acceptance.
  - §5.5: OpenRouter may suspend or terminate access to a Model if a violation is suspected "or if we are required or requested to do so by the applicable Model Provider"; the customer must then contact the Model Provider; advance notice is best effort only.
  - §5.7: Restricted Models (providers that exclude certain entities or countries) may not be reached through OpenRouter, including via VPNs or proxies; breach is material.
  - §5.8: OpenRouter does not modify or waive Model Terms; they govern use of the model "to the extent required by the applicable Model Provider".
  - §5.9: customer must provide information or certifications a provider requests, or lose access.
- **§6 User content.** Customer grants OpenRouter a licence to process content to run the service. §6.1: OpenRouter has opted out of model training "where possible"; providers may train under their own terms. §6.2: opting in to prompt logging grants OpenRouter a perpetual licence including to sell content in anonymised form. §6.3: opt-in Private Prompt Storage; processing-related storage for batch and large requests; retention per feature docs. §6.5: a hosted model categorises inputs anonymously for rankings. §6.7: inputs are screened for CSAM and malware.
- **§7 Prohibited conduct (relevant items).** Multiple accounts as one user to bypass limits; accessing the service "for purposes of reselling API access to Models or otherwise developing a competing service"; selling or transferring the access granted; Red Teaming of Models (prompt injection, jailbreaking) without written approval (§8 describes the request process, typically answered within 5 business days).
- **§9 Termination.** OpenRouter may terminate or suspend "at any time for any reason or no reason, with or without notice"; remaining credits are refunded within 30 days unless termination is for breach.
- **§10.2 DPA.** For organisations or commercial use, the Data Processing Agreement is incorporated (see S-486).
- **§11 Changes.** 30 days' notice for material changes; other changes effective on posting.
- **§17 Liability.** Aggregate cap: greater of fees paid in the prior 12 months or $100. §18: New York law. §19: binding arbitration (AAA), class-action waiver.

### Enterprise Terms of Service
- **§2.1 Licence.** Non-exclusive, non-transferable, non-sublicensable licence to create API keys or use BYOK to (i) access and internally use the service and (ii) make it available to the customer's End Customers.
- **§2.2 AI Model Terms.** Customer must review and agree to each model's terms before use; violations (detected by OpenRouter or reported by the provider) can lead to suspension by OpenRouter and/or the provider; "Each AI Model Provider retains sole control". §2.2.3: OpenRouter "does not configure any customer accounts to opt-out of data training"; the customer is responsible for checking training and IP terms.
- **§2.3 Restrictions.** Includes "rent, resell or otherwise allow any third-party access to or use of the Service" (alongside the End Customer licence above).
- **Subcontractors.** OpenRouter is responsible for its subcontractors (e.g. hosting), but AI Model Providers acting as model providers are expressly not subcontractors.
- The Enterprise Terms embed a DPA with the same 30-day new-subprocessor notice that excludes AI Model Providers (see S-486).

### Privacy Policy (Model Provider sections)
- Inputs are sent to the Model Provider the user selects "or that is selected through automatic routing"; providers' practices differ, and some may train.
- With a DPA, "the terms of that agreement and our separate agreements with Model Providers" govern provider handling. OpenRouter "contractually require[s]" providers to follow data-protection law, but each provider's own terms govern its independent use.
- Personal data may be transferred to the US; image/audio/video inputs are not persisted beyond routing, except for abuse, security, billing or legal needs.

### Per-provider terms for Claude (provider and model pages)
- The Anthropic provider page links "Terms of Service" to `anthropic.com/legal/commercial-terms`. On the Claude Opus 5.5 model page (embedded endpoint data, read 2026-11-30) the five endpoints each carry their own terms link: Anthropic and Claude Platform on AWS → Anthropic Commercial Terms; Amazon Bedrock → AWS Service Terms; Google Vertex → Google Cloud terms; Azure → Microsoft AI Code of Conduct. So one model slug maps to five different upstream terms, depending on which provider routing picks (see S-487).
- No public statement from Anthropic naming OpenRouter as an approved reseller or partner was found (a web search returned none; Anthropic's Claude Code gateway docs say it does not endorse or audit third-party gateway products, S-489).

## Key quotes
1. ToS §7: "access the Site or Service for purposes of reselling API access to Models or otherwise developing a competing service"
2. ToS §5.1: "to the extent you incorporate the Service into your own products and services"
3. ToS §5.5: "Each Model Provider retains sole control over access to its Model."
4. Enterprise Terms §2.3.7: "rent, resell or otherwise allow any third-party access to or use of the Service"
5. Enterprise Terms (subcontractors): "AI Model Providers, acting in their capacity as third party model providers, are not subcontractors of OpenRouter."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "No re-billing. We do not resell, proxy or mark up model access" ([model-access](../../../docs/model-access/README.md)) | OpenRouter bars reselling API access and transferring access; a customer may build products for its own customers | ✅ consistent: the rule holds for OpenRouter too, so the client, not us, holds the OpenRouter organisation |
| "The client owns the provider organisation" (model-access) | OpenRouter has organisational accounts with Admin Users who set logging, ZDR and training; the account holder answers for all activity and charges | ✅ the same structure exists; the client is the Admin |
| Suspension can cover the whole account (model-access, from S-464) | OpenRouter may suspend per Model at a provider's request, or terminate the account for any reason without notice | ⚠️ adds a second party who can suspend: both OpenRouter and the upstream provider |
| A route that loses its basis is removed by a person; no automatic switch (model-access "When terms change") | Model Terms changes are accepted by continued use; OpenRouter does not notify per model | ⚠️ the quarterly re-read must cover OpenRouter's terms **and** each pinned upstream's terms |

## Relevance to our framework
Q14 (model provider terms), model-access, compliance, cost. Answers the terms half of "can lanes run on OpenRouter": yes for automated use inside the client's own factory, under the client's own OpenRouter organisation; no if we hold the account and pass access to clients.
- **(a) Pattern:** an aggregator is a contract layer on top of the model provider's terms: its own terms (no resale, account liability, suspension) **plus** the flowed-down Model Terms of whichever upstream serves the call. Who holds the aggregator account decides who is the reseller.
- **(b) Lightest adoption:** treat OpenRouter as one more provider row on the compliance sheet, never a different mode: the client creates the OpenRouter organisation and is its Admin; the sheet row lists OpenRouter's terms version (ToS 2026-08-31, DPA 2026-08-26) **and** the pinned upstream's terms (e.g. Anthropic Commercial Terms for `provider.only: ["anthropic"]`). Onboarding adds one question: "who is the Admin User of the OpenRouter organisation?" (must be the client). Our fee stays flat; OpenRouter's 5.5% credit fee is the client's cost.
- **(c) Values:** serves *seams, not vendors* (an OpenAI-compatible and Anthropic-compatible endpoint is a configuration swap) and *the client owns it* when the client holds the organisation. Strains *thin by default* (a second contract layer, a second suspension authority and a $100-floor liability cap) and *safe by structure* only if routing is left to the default (see S-487).
