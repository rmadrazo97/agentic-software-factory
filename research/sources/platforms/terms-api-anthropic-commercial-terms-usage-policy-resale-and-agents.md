# Anthropic Commercial Terms of Service, Usage Policy, Supported Regions Policy and Service Specific Terms: resale, end users, account liability and agentic use

> **Source record**
> - **ID:** S-464
> - **Author / org:** Anthropic
> - **Type:** platform/repository (legal terms and policies)
> - **Date:** Commercial Terms effective 2025-06-17; Usage Policy effective 2026-11-12; Supported Regions Policy effective 2026-11-12; Service Specific Terms effective 2026-08-31
> - **URL:** https://www.anthropic.com/legal/commercial-terms (+ https://www.anthropic.com/legal/aup, https://www.anthropic.com/supported-countries, https://www.anthropic.com/legal/service-specific-terms)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all four pages fetched as HTML and read as plain text)
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
S-356 read the Commercial Terms for training, output ownership, IP defence and the DPA. This record reads the same terms (and the policies they incorporate) for the Q14 question: what a consultancy may do with a per-token API account when it runs automated agents for several clients. The terms let the customer use the API "to power products and services" for its own customers and end users, but forbid reselling the Services "except as expressly approved by Anthropic", make the customer responsible for all activity under its account, and let Anthropic suspend the whole account if any User breaks the Usage Policy. The Usage Policy (new version, 12 November 2026) makes builders responsible for what their agents do through tools, and lists as platform abuse reselling or proxying access "through unauthorized means, including services that route requests through consumer subscriptions". The Supported Regions Policy excludes entities that are headquartered in, or majority-owned from, unsupported regions, wherever their staff sit. The Service Specific Terms say marketplace (cloud) use is billed by the cloud provider, and that "Covered Models" can be retained for safety review even under a Zero Data Retention commitment.

## Detailed notes

### Commercial Terms (effective 2025-06-17)
- **Scope:** govern the customer's use of Anthropic API keys and offerings that reference the terms; "not for consumer use". Contracting entity is Anthropic Ireland for EEA, Swiss and UK customers, Anthropic PBC elsewhere.
- **A.1 Overview:** permission to use the Services "including to power products and services Customer makes available to its own customers and end users ('Users')". Building products and agents on the API for other people is the intended use.
- **B Customer Content:** Inputs are submissions "by Customer or its Users"; no training on Customer Content (see S-356).
- **D.2 Policies:** Customer and its Users must comply with the Usage Policy, the Supported Regions Policy and the Service Specific Terms, all incorporated. The customer must cooperate with requests to verify its identity and use.
- **D.3 Outputs:** the customer decides whether outputs fit its use, "including where human review is appropriate", and must tell its Users not to rely on factual assertions without checking.
- **D.4 Use restrictions:** no building a competing product, training competing models, or "resell the Services except as expressly approved by Anthropic"; no reverse engineering; no helping a third party do these. The terms do not define "resell", so whether re-billing one client's token usage at cost or with a margin counts as resale is not answered by the text.
- **D.5 Service account:** the customer "is responsible for all activity under its account" and must report a compromised account.
- **H Fees:** fees incurred "by its account"; published rates can change on 30 days' notice; prepaid credits are possible; non-payment can suspend access.
- **I.3 Suspension:** Anthropic may suspend "any portion or all" of the Services if the customer **or any User** violates the Usage Policy, regions policy or use restrictions; no liability for suspension. One User's misuse can stop the whole account.
- **K.2 Customer indemnity:** the customer defends Anthropic against claims about its or its Users' Inputs, or use in breach of the Usage Policy or D.4. Whoever holds the account carries this for every client whose code flows through it.
- **L.3 Liability cap:** each side's liability is limited to fees paid in the previous 12 months (indemnities excluded from the cap).
- **M.4 Assignment:** neither side may assign without consent (Anthropic may assign to an affiliate or in a sale). An account cannot simply be handed to a client later; the client would open its own.
- **M.3 Changes:** terms can change on 30 days' posting, immediately for legal changes.

### Usage Policy (effective 2026-11-12)
- Applies to everyone who submits inputs, including API developers, "customers accessing Claude through cloud providers and authorized resellers", and end users of products that integrate Claude.
- Enforcement: the Safeguards Team detects and monitors; possible responses are warning, throttling, limiting, suspending or terminating access. Real-time safeguards may block outputs; a block alone is not a violation. A Cyber Verification Program offers adjusted safeguards for verified dual-use security work.
- **Cyber (relevant to coding agents):** prohibits discovering or exploiting vulnerabilities without the owner's authorisation, malware, bypassing security controls without authorisation, and automated tools to compromise systems at scale. Explicitly does not prohibit security research and testing on systems you own or operate, or with the owner's authorisation or in a bug-bounty scope.
- **Platform abuse:** no multiple accounts to avoid detection or guardrails; no automated account creation; no ban evasion through another account "or providing access to a person or entity that was previously banned"; no access in breach of the Supported Regions Policy; no jailbreaking or prompt injection against the product's guardrails without authorisation; no using outputs to train a model without authorisation; and no reselling, proxying or otherwise providing access "through unauthorized means, including services that route requests through consumer subscriptions or misrepresent the product or client being used".
- **High-risk use cases** (health, legal, finance, housing, employment and similar): a qualified human must review an AI recommendation before it is delivered or acted on, and the affected person must be told AI was involved. Ordinary software engineering is not on this list.
- **Additional guidelines:** consumer-facing chatbots and agents must disclose they are AI; and "Agentic use cases must comply with the Usage Policy", with users responsible for agents they build or deploy, "including actions those agents take through tools, browsers, or connected systems".
- No clause limits running hours, automation or concurrency as such; volume is governed by rate and spend limits (S-465).

### Supported Regions Policy (effective 2026-11-12)
- Covers apps, API and models through cloud platforms and resellers. Unsupported use includes persons physically in an unsupported region (even staff of supported entities), entities incorporated or headquartered there, and entities majority-owned or controlled from there, wherever their people are. The list at retrieval names 185 countries and regions; Ukraine is listed except five occupied regions.

### Service Specific Terms (effective 2026-08-31)
- **B Beta Services:** "as-is", no indemnity, liability capped at the lesser of $1,000 and 12 months' fees.
- **D Marketplace Services:** Anthropic Services sold through cloud marketplaces are paid to the marketplace provider; the customer must also follow the marketplace provider's policies. Bedrock (AWS) and Vertex AI (Google) are named as "Hosted Services" where Anthropic's access technology does not give it access to the customer's cloud instance (subject to F).
- **E Development Partner Program:** opt-in mode that lets Anthropic train on submitted data. Must stay off for client work.
- **F Covered Models:** for models Anthropic designates as Covered, Anthropic may retain and safety-review inputs and outputs, and this "supersedes" modified retention commitments such as ZDR; via a cloud platform, Anthropic processes that data under its DPA.
- **G Trusted Access and Verification Programs:** separate opt-in terms for gated models or capabilities.

## Key quotes
1. "including to power products and services Customer makes available to its own customers and end users" (Commercial Terms §A.1)
2. "resell the Services except as expressly approved by Anthropic" (Commercial Terms §D.4)
3. "Customer is responsible for all activity under its account." (Commercial Terms §D.5)
4. "Resell, proxy, or otherwise provide access to Claude through unauthorized means, including services that route requests through consumer subscriptions" (Usage Policy, Do Not Abuse Our Platform)
5. "Users are responsible for ensuring that agents they build or deploy, including actions those agents take through tools, browsers, or connected systems, comply with this Usage Policy." (Usage Policy, Additional Use Case Guidelines)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Compliance sheet: "Commercial terms only, never a consumer seat" | Commercial Terms are business-only; the Usage Policy names routing requests through consumer subscriptions as unauthorised access | ✅ confirmed, and now a policy rule, not only a data-use preference |
| Security: "One key per client" and owner question 1 (client's account or ours re-billed?) | Suspension (I.3) and the customer indemnity (K.2) attach to the whole account and to every User's inputs; resale needs Anthropic's express approval and "resell" is undefined | ⚠️ the terms do not forbid us holding the account, but they make one shared account a single point of suspension and liability across clients; re-billing needs counsel |
| S-356 note: ZDR is a per-organisation add-on | Service Specific Terms §F: Covered Models may be retained for safety review, superseding ZDR | ⚠️ adds an exception: ZDR does not cover Covered Models |
| Security: provider safety features stay on (S-358 for OpenAI) | Usage Policy forbids bypassing guardrails or prompt-injecting the product without authorisation | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** the provider contract follows the account, and every liability in it (all activity, all Users' inputs, suspension for any User's breach) lands on the account holder. Resale is a named restriction that needs approval. So the cleanest structure is that **each client holds its own provider account under commercial terms**, and we are a User or developer inside it, not a reseller.
- **(b) Lightest adoption:** no new component. The compliance sheet's "who holds the contract" row defaults to "client"; the model map names the client's organisation or workspace; onboarding adds three checks to the existing walkthrough: commercial terms accepted by the client, Development Partner mode off, client entity in a supported region (including ownership). Where we must hold the account, it is a recorded values exception with one organisation per client (never one shared organisation) and counsel's written view on whether re-billing is "resale".
- **(c) Values:** serves **9 The client owns it** (the client holds the contract and can keep it when we leave; M.4 means an account cannot be handed over later) and **5 Safe by structure** (one client's misuse cannot suspend another client's factory). Strains **1 Thin by default** a little: client-held accounts mean a provider onboarding step per client. The agentic clause fits **6 Autonomy inside bounds**: the terms put responsibility for agent tool actions on whoever deploys the agent, which our fixed checks and credential-free sandbox already carry.
