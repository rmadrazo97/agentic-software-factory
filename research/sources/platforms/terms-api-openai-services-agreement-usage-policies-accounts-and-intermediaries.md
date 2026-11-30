# OpenAI Services Agreement (accounts, end users, key transfer, usage limits) and OpenAI Usage Policies (model-access intermediaries, automation of high-stakes actions)

> **Source record**
> - **ID:** S-466
> - **Author / org:** OpenAI
> - **Type:** platform/repository (legal terms and policies)
> - **Date:** Services Agreement effective 2026-01-01; Usage Policies effective 2026-11-20 (changelog entry 2026-10-21)
> - **URL:** https://openai.com/policies/services-agreement/ (+ https://openai.com/policies/usage-policies/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both pages fetched as HTML and read as plain text)
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
S-358 read the OpenAI Services Agreement for output ownership, data use and the indemnity. This record reads the account and use clauses that decide who should hold an API account in a multi-client factory. The agreement grants the right to build "Customer Applications" on the API and make them available to End Users, but the customer is responsible for everything under its Account, may not "resell or lease access to its Account", and may not "buy, sell, or transfer API keys" to or from a third party, nor circumvent rate limits or "Usage Limits". Affiliates share one workspace and organisation ID unless they sign their own order form. The Usage Policies effective 20 November 2026 add that anyone operating a "model-access intermediary platform" that lets third parties access OpenAI models directly needs OpenAI's prior approval, while an application that merely uses the models to power its features does not. They also forbid automating high-stakes actions in listed sensitive areas without human review.

## Detailed notes

### Services Agreement (effective 2026-01-01)
- **Contracting party:** OpenAI OpCo, LLC outside the EEA and Switzerland; OpenAI Ireland Ltd for EEA and Swiss customers; OpenAI Public Sector if named on an order form. Governing law Ireland (EEA, Swiss, UK customers) or California.
- **§1.4 Affiliates:** OpenAI provisions each customer with a dedicated workspace and organisational ID. Affiliates may use the customer's Account, in the same workspace and org ID, and the customer is liable for them. An affiliate that wants separate purchase and use signs its own order form and gets a separate workspace and org ID.
- **§1.5 Usage-based services:** OpenAI charges on usage as calculated by OpenAI.
- **§2.2 Use:** right to use the API "to integrate the Services into Customer Applications and to make Customer Applications available to End Users". "Customer Application" means the customer's applications, products or services that integrate with an OpenAI API. "End User" includes anyone who uses Customer Applications, among them the customer's "consultants, customers, agents".
- **§3.1 Account:** accurate account information; no sharing of credentials between users; "Customer may not resell or lease access to its Account or any End User Account."
- **§3.2 End Users:** the customer is responsible for all activity under its Account, including End Users who use a Customer Application, and must obtain end-user consents needed for the service.
- **§3.3 Restrictions** (customer and End Users): (a) laws and OpenAI Policies; (b) third-party rights; (c) minors without consent; (d) reverse engineering; (e) using Output to build competing models except a Permitted Exception (internal classifiers and embeddings; OpenAI's own fine-tuning); (f) extracting data other than as permitted; **(g) buying, selling or transferring API keys with a third party**; **(h) circumventing rate limits or bypassing protective measures or safety mitigations**; **(i) violating or configuring around Usage Limits**.
- **§6.1 Fees:** payable to OpenAI "or Customer's reseller", so OpenAI contemplates authorised resellers in the billing chain. Price changes on the pricing page take effect 14 days after posting (§6.6).
- **§8 Suspension:** OpenAI may ask the customer to suspend an End User who breaches the agreement or causes a security emergency, and may do it itself if the customer does not; it may limit or suspend the customer's whole access for breach of the agreement or policies, with reasonable efforts to notify first.
- **§11.3:** customer content deleted within 30 days of termination unless law or written agreement says otherwise.
- **§13.2 Customer indemnity:** the customer defends OpenAI against claims about use in breach, **Customer Applications**, and Customer Content.
- **§16.7 Assignment:** OpenAI may assign to an affiliate; either party to a successor of substantially all its business with 30 days' notice. No general right to hand the account to another company.
- **§16.12 Geography:** the customer and End Users may not access or offer access outside OpenAI's supported countries and territories.
- **§16.13 Changes:** reasonable notice; at least 30 days for material changes.

### Usage Policies (effective 2026-11-20)
- Universal rules across products. Relevant prohibitions: "destruction, compromise, or breach of another's system or property, including malicious or abusive cyber activity", "unsolicited safety testing", and "circumventing our safeguards".
- **High-stakes automation:** forbids "automation of high-stakes actions in sensitive areas without human review", listing critical infrastructure, education, housing, employment, financial activities and credit, insurance, legal, medical, essential government services, product safety components, national security and migration. Software delivery as such is not listed, but a factory building software that itself takes such actions must keep human review in that product.
- **Training other models:** may not use OpenAI models or outputs to generate, select or supply training material, rubrics, RL environments or feedback signals for models meant as substitutes for OpenAI's; applies whether done "for another party"; research, software development, evaluation and benchmarking are allowed within these limits.
- **Model-access intermediaries:** operators of a platform that "enables third parties to directly access OpenAI models" need OpenAI's prior review and approval; this "does not apply solely because an application integrates OpenAI models to power its features or functionality". Added in the 2026-10-21 update.
- Enforcement: loss of access or other penalties; an appeal path exists.

## Key quotes
1. "Customer may not resell or lease access to its Account or any End User Account." (Services Agreement §3.1)
2. "buy, sell, or transfer API keys from, to, or with a third party" (Services Agreement §3.3(g), as a restriction)
3. "OpenAI provisions the Services to specific entities using dedicated workspaces and organizational IDs." (Services Agreement §1.4(a))
4. "If you operate a model-access intermediary platform or other service that enables third parties to directly access OpenAI models, you must obtain our prior review and approval." (Usage Policies, OpenAI-approved use)
5. "This requirement does not apply solely because an application integrates OpenAI models to power its features or functionality." (Usage Policies, OpenAI-approved use)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-358 / security: provider safety features stay on, no silent fallback | §3.3(h) forbids bypassing safety mitigations and circumventing rate limits; a fallback across accounts or keys to get around limits would breach (h) and (i) | ✅ confirmed and strengthened |
| Security owner question 1: the client's account, or ours and re-billed? | Building an application used by the customer's "consultants, customers" is allowed; reselling or leasing account access and transferring keys are not; direct model access for third parties needs approval | ⚠️ holding the account ourselves is allowed only if the client uses our factory (an application), never if we hand out keys or raw model access; re-billing tokens is not addressed |
| Security: "One key per client" | Keys belong to projects (S-467); §3.3(g) bars transferring a key to a third party | ✅ a key we create in our account may not be given to the client, and vice versa: the key must stay with the account holder |

## Relevance to our framework
- **(a) Pattern:** the agreement treats the account holder as the builder of an application and makes it liable for every End User and for the application itself (§13.2). Account access and keys are not transferable, and raw model access for third parties needs approval. So whoever holds the key must also be whoever runs the proxy that uses it, and clients must never receive our key (or we theirs) as a transfer.
- **(b) Lightest adoption:** the client holds the OpenAI organisation (its own order form or self-serve terms) and creates a project and service-account key for the factory (S-467); the key lives only in the client's factory deployment, loaded into the run proxy, which is exactly what identity's credential rule already does. If we must hold the account, the factory is our Customer Application and the client is an End User of it; we never expose the key, a pass-through endpoint, or general model access to the client, and counsel confirms that re-billing usage is not "reselling access". Retry logic honours limits and never hops keys to escape them.
- **(c) Values:** serves **5 Safe by structure** (keys never leave the proxy; no limit-dodging fallbacks) and **9 The client owns it** (client-held organisation; the account cannot be assigned to the client later). Supports **3 Seams, not vendors**: the provider seam is configuration naming the client's account, not ours. No strain on **6 Autonomy inside bounds** for ordinary software work; only factories building products in the policies' high-stakes list must keep a human review step in that product.
