# Microsoft Foundry: "Claude in Microsoft Foundry" (Anthropic docs), "Data, privacy, and security for Models sold by Azure", "Foundry Models sold directly by Azure", "Microsoft Enterprise AI Services Code of Conduct" and "Quotas and limits" (quota tiers)

> **Source record**
> - **ID:** S-470
> - **Author / org:** Anthropic (Claude Platform docs); Microsoft (Microsoft Learn)
> - **Type:** platform/repository (official documentation and policy)
> - **Date:** Microsoft pages: data privacy 2026-05-18, models sold by Azure 2026-09-21, Code of Conduct 2026-05-01, quotas 2026-08-20 (page `ms.date` values); Anthropic Foundry page undated (read 2026-11-30)
> - **URL:** https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry · https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy · https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure · https://learn.microsoft.com/en-us/legal/ai-code-of-conduct · https://learn.microsoft.com/en-us/azure/foundry/openai/quotas-limits
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. The five pages were fetched as HTML and read as plain text (Code of Conduct read through its requirements and usage restrictions; the content-category list skimmed). The Microsoft Product Terms, the Microsoft Products and Services Data Protection Addendum and the Azure Marketplace terms for the Claude offer were **not** read.
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
Azure has two kinds of model in Foundry. **Models sold by Azure** (all Azure OpenAI models and selected others) are hosted and operated by Microsoft, billed through the Azure subscription, covered by Azure SLAs and the Microsoft data protection addendum; prompts and completions are not available to OpenAI or other model providers and are not used to train foundation models. **Claude in Microsoft Foundry** is an Anthropic-operated service, either on Azure infrastructure or on Anthropic's, billed through the Azure Marketplace in Claude Consumption Units, with Anthropic acting as an independent processor for Microsoft and Anthropic's data-use terms applying. All Microsoft AI services sit under the Enterprise AI Services Code of Conduct, which requires customers whose applications act "autonomously or with varying levels of human intervention" to apply strong input and output controls, disclose AI-generated actions, test continuously with human oversight, and secure resource permissions. Quotas are per Azure subscription (not tenant), in seven automatic quota tiers. For a factory, Azure lets a client keep model access inside its own subscription, RBAC and private network.

## Detailed notes

### Claude in Microsoft Foundry (Anthropic docs)
- Two hosting options chosen per deployment: **hosted on Azure** (Anthropic-operated on Azure infrastructure; some Opus, Sonnet and Haiku models; Global Standard or US Data Zone Standard) and **hosted on Anthropic** (Anthropic infrastructure; all Claude models on Foundry; Global Standard).
- Hosted on Azure: prompts and completions are processed and retained content stored on Azure; operational data without prompts or completions (classifier scores, identifiers, usage and billing) is stored on Anthropic's systems outside Azure.
- Anthropic "acts as an independent processor for Microsoft"; customers are subject to Anthropic's data-use terms.
- Setup: an Azure subscription and an RBAC role (Foundry User or Cognitive Services User) on a Foundry **resource**; deployments inside the resource are what requests name. Resources can be placed on a private Azure Virtual Network. The first Claude deployment asks the user to accept the Azure Marketplace terms and subscribe to the offer.
- Auth: API keys or Microsoft Entra ID tokens (Entra required for some models).
- Billing: Azure Marketplace, metered hourly in Claude Consumption Units, invoiced monthly in arrears on the Azure bill; not prepaid, no commitment. US Data Zone deployments carry the 1.1× US-only multiplier (S-465).
- Several deployments of one model with different names can hold separate configurations or rate limits. Rate-limit increases are requested through the Azure portal or support.

### Data, privacy, and security for Models sold by Azure (2026-05-18)
- Prompts, completions, embeddings and training data are not available to other customers, not available to OpenAI or other providers of models sold by Azure, not used by those providers to improve their models, and not used to train foundation models without permission. These models are hosted in Microsoft's Azure environment and do not interact with OpenAI's own services.
- Processing stays in the customer-specified geography for standard deployments; Global deployments may process anywhere the model is deployed; Data Zone deployments within the zone (for example anywhere in the US).
- Abuse monitoring: algorithms flag possible misuse; a sample of prompts and completions may be reviewed, stored in a per-geography store logically separated by customer resource. Customers can apply for **modified abuse monitoring** (no storage or human review, automated review still possible). For models released on or after 2026-11-01, modified abuse monitoring will stop being available from a date to be announced, with at least 30 days' notice.

### Foundry Models sold directly by Azure (2026-09-21)
- Two catalogue categories: models sold by Azure (hosted and operated by Azure, billed through the subscription, covered by Azure SLAs, supported by Microsoft) and models from partners and community (their own terms of use).

### Microsoft Enterprise AI Services Code of Conduct (2026-05-01)
- Applies to all customers of Microsoft AI Services, in addition to the Product Terms and Acceptable Use Policy; replaces earlier codes and is aligned with emerging regulation such as the EU AI Act.
- **Requirements** for applications, "including applications that make decisions, or take actions, autonomously or with varying levels of human intervention": detect fraudulent user behaviour; strong technical controls on inputs, outputs, decisions and actions to limit misuse beyond the intended purpose; disclose AI-generated output, decisions or actions so nobody believes a human did them; thorough, continuous testing with appropriate human oversight; feedback channels for abuse reports; scenario-specific mitigations including meaningful human oversight; notices and consents; robust security and access control, including protecting the AI resource's permissions.
- **Restrictions** include decisions or actions without appropriate human oversight that may have a consequential impact on a person's legal or financial position, opportunities or rights.
- Content released through the services must be original, licensed or otherwise lawfully used; the customer is responsible for rights in its inputs.

### Quotas and limits (2026-08-20)
- Quotas are not enforced at tenant level; the highest scope is the **Azure subscription**. After 7 May 2026, Foundry began moving to subscription-level quota pools shared across resources and regions (Global Standard deployments of the same model share one pool across regions).
- **Quota tiers:** Free and Tiers 1 to 6; the initial tier depends on current usage; tiers rise automatically with consumption, payment history and the subscription's Azure offer, and the customer's relationship with Microsoft is considered: customers with enterprise agreements (EA, MCA-E) are assigned higher quota tiers. Customers can opt out of auto-upgrade (`NoAutoUpgrade`), for example where quota is used to bound spend (the page says this is not Azure best practice). Free-tier subscriptions cannot request increases; others can, subject to review.

## Key quotes
1. "Anthropic acts as an independent processor for Microsoft." (Claude in Microsoft Foundry)
2. "are NOT available to OpenAI or other providers of Models sold by Azure." (Data, privacy, and security, on prompts and completions)
3. "Quotas and limits aren't enforced at the tenant level. Instead, the highest level of quota restrictions is scoped at the Azure subscription level." (Quotas and limits)
4. "Implement strong technical controls on inputs and outputs, including decisions made and actions taken by their applications" (Code of Conduct, Responsible AI requirements)
5. "CCUs are not prepaid credits. There is no CCU balance or commitment." (Claude in Microsoft Foundry, billing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: Azure as a model-gateway implementation | Both OpenAI models (sold by Azure) and Claude (Marketplace, Anthropic-operated) run inside a client's Foundry resource, under the client's subscription, RBAC and VNet | ✅ confirmed; the processor differs by model (Microsoft for models sold by Azure, Anthropic as Microsoft's independent processor for Claude) |
| Values 5 / identity: credentials outside the sandbox, scoped access | Code of Conduct requires robust access control and protecting AI resource permissions; Entra ID tokens are supported | ✅ consistent; Entra tokens at the proxy avoid a static key |
| Compliance: sub-processor list per client | On Azure the chain is client → Microsoft → (for Claude) Anthropic as independent processor; operational data for Claude leaves Azure | ⚠️ the compliance sheet must name both for an Azure-Claude client |

## Relevance to our framework
- **(a) Pattern:** subscription-scoped model access in the client's Azure tenant: a Foundry resource per factory, deployments named per model, quota and billing on the client's subscription, network isolation by VNet, identity by Entra. The Code of Conduct turns our existing controls (fixed checks, disclosure of agent authorship, scoped permissions) into documented compliance with a provider requirement for autonomous applications.
- **(b) Lightest adoption:** for an Azure client, the model map names the Foundry resource and deployment (the deployment name is what requests use) and the run proxy uses an Entra token for a managed identity with only the Foundry User role on that resource. Do not opt out of quota auto-upgrade; bound spend with our own caps. A client with an enterprise agreement starts on a higher quota tier than a new subscription of ours would, one more practical reason for the client to hold the route. The compliance sheet lists Microsoft and, for Claude, Anthropic as independent processor, and notes that Claude's operational data is stored outside Azure. Agent-authored pull requests already carry the agent stamp (identity), which meets the Code of Conduct's disclosure requirement for software changes.
- **(c) Values:** serves **9 The client owns it** (subscription, tenant, network and bill are the client's), **5 Safe by structure** (managed identity, no key; VNet) and **3 Seams, not vendors**. Strains **1 Thin by default**: Entra token acquisition is a third auth adapter at the proxy; build it only for the first named Azure client.
