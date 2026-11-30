# AWS Service Terms §50 (AI Services, Amazon Bedrock) and "Serverless Third-Party Models on Amazon Bedrock" terms (Anthropic on Bedrock Commercial Terms; OpenAI Services Agreement – Amazon Bedrock) + Claude Platform docs "Claude Platform on AWS" and "Claude in Amazon Bedrock"

> **Source record**
> - **ID:** S-469
> - **Author / org:** Amazon Web Services; Anthropic; OpenAI (terms hosted by AWS); Anthropic (Claude Platform docs)
> - **Type:** platform/repository (legal terms and official documentation)
> - **Date:** AWS Service Terms last updated 2026-11-23; Anthropic on Bedrock Commercial Terms version 2025-08-18; OpenAI Services Agreement – Amazon Bedrock version "June 2026"; Claude Platform docs undated (read 2026-11-30)
> - **URL:** https://aws.amazon.com/service-terms/ (§20, §50) · https://aws.amazon.com/legal/bedrock/third-party-models/ · https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws · https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock-legacy
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the sections cited (pages fetched as HTML and read as plain text); the full third-party list was skimmed and only the Anthropic and OpenAI entries read; AWS Bedrock's own quota documentation was not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
AWS offers three ways for a client to use frontier models without a direct contract with the model company's own billing: **Amazon Bedrock** (AWS operates inference; third-party models are "Third-Party Content" sold through AWS Marketplace rules), **Claude Platform on AWS** (Anthropic operates the full Claude API; AWS provides IAM authentication and Marketplace billing), and OpenAI models on Bedrock. In every case the model company's terms still bind the customer: Anthropic's models on Bedrock come with an "Anthropic on Bedrock" copy of the Commercial Terms (same resale restriction and Usage Policy), and OpenAI's models on Bedrock come with a Bedrock-specific Services Agreement. That OpenAI agreement adds a use-case restriction that matters directly to a consultancy: without written approval from OpenAI or AWS, a customer may not integrate the models into products or services that "provide third parties open-ended or automated coding capabilities", or that resell models or act as a pass-through proxy, while "Internal coding, software development, and cybersecurity use is permitted." Bedrock keeps inputs and outputs of certain models up to 30 days for abuse detection. Claude Platform on AWS makes Anthropic the processor, accepts Anthropic's Commercial Terms and Usage Policy at setup, supports workspaces with IAM scoping per workspace, and uses a separate capacity pool.

## Detailed notes

### AWS Service Terms (last updated 2026-11-23)
- **§20 AWS Marketplace buyer terms:** unless a separate licence says otherwise, a buyer may not resell or sublicense Marketplace content; AWS may remove content that violates policies; for third-party products resold by AWS, AWS is the invoicing party.
- **§50.2:** output of AI Services is the customer's content; output may not be unique.
- **§50.3:** for a listed set of AI services (not Bedrock), AWS may use AI content to improve the service; Bedrock is not in that list.
- **§50.4:** the customer gives end users privacy notices and gets consents for AI processing.
- **§50.5:** no using AI services to generate content to train a similar model, unless the service permits.
- **§50.10:** AWS's generative-AI output indemnity covers a named list of AWS's own models and services (Nova, Titan, Q, Kiro and others); third-party models on Bedrock are not in the list. Exclusions include disabling filters and disregarding instructions.
- **§50.12 Amazon Bedrock:**
  - 50.12.1: third-party models are "Third-Party Content"; using one means agreeing to that model's terms; Marketplace rules (§20) apply to models sold by third parties; AWS, Inc. is the invoicing party.
  - 50.12.2: for models listed on the abuse-detection page, Bedrock stores inputs and outputs up to 30 days solely to detect violations of AWS's or the model provider's policies, and may review them.
  - 50.12.3: provisioned-throughput commitments are non-transferable and non-cancellable.
  - 50.12.4: customised (fine-tuned) models are for the customer's exclusive use; providers cannot access them.
  - 50.12.5: AWS may share information about use of a third-party model, not including customer content, with that provider; Anthropic products such as Claude Code may embed metadata that AWS reports to Anthropic for usage attribution.

### Third-party model terms page
- Lists 18 model sellers. Some models are "sold by AWS" with additional terms on a model card (AI21, Qwen, OpenAI open-weight models); others are "sold by" the model company with its own agreement (Anthropic, Cohere, OpenAI's proprietary models).
- **Anthropic on Bedrock – Commercial Terms (version 2025-08-18):** "Anthropic Services on Amazon Bedrock are sold by Anthropic". The text mirrors the direct Commercial Terms (S-464): permission to power products for the customer's own customers and end users; no training on customer content; Usage Policy, Supported Regions Policy and Service Specific Terms incorporated; no reselling "except as expressly approved by Anthropic"; customer responsible for all activity under its account.
- **OpenAI Services Agreement – Amazon Bedrock (version June 2026):** applies to all OpenAI services on Bedrock except certain open-weight models and some GovCloud offerings.
  - 1.2: AWS is not a party; OpenAI is responsible for the models, not for AWS infrastructure, accounts, security, support or billing.
  - 1.3: right to integrate the services into Customer Applications through Bedrock and make them available to End Users.
  - 2.2: same restrictions as the direct agreement (S-466), including no buying, selling or transferring API keys, no circumventing rate limits or safety mitigations, and no configuring around Usage Limits.
  - **2.3 Use-case restrictions:** unless approved in writing by OpenAI or AWS, no integrating the service into products or services that (a) give third parties open-ended or automated coding capabilities, (b) resell models or act as a marketplace, public model proxy or pass-through access service, (c) provide cybersecurity products or services to third parties, or (d) do biological or life-sciences R&D. Internal coding, software development and cybersecurity use is allowed. Approval requests go through the AWS account team.
  - 3.1: customer owns output; 4.1: fees paid to OpenAI via AWS.

### Claude Platform on AWS (Anthropic docs)
- Anthropic operates the inference stack; AWS supplies SigV4 or API-key authentication, IAM, and billing through AWS Marketplace (in "Claude Consumption Units"). Anthropic is the data processor for inputs and outputs; AWS processes billing and identity metadata. Same data retention as the first-party API; ZDR on request.
- Sign-up from the AWS Console provisions a **new** Anthropic organisation tied to the AWS account and accepts Anthropic's Commercial Terms and Usage Policy; existing organisations cannot be converted. Console access is federated through IAM.
- Workspaces exist; requests name the workspace in a header; IAM policies on workspace ARNs can confine a principal to one workspace (see S-465). New organisations start on the Start tier and rise with paid Marketplace invoices. Private offers apply discounts from acceptance, not retroactively.
- Separate capacity pool from both the first-party API and Bedrock; the docs say you can run on more than one platform and fail over between them. PrivateLink supported.
- For FedRAMP High or HIPAA readiness, or where AWS must be the sole processor, the docs point to Bedrock instead.

### Claude in Amazon Bedrock (Anthropic docs, bedrock-runtime page)
- Model access is requested per AWS account and region; newer models are called through cross-region inference profiles. Global endpoints route dynamically; regional (geographic) profiles keep data in a geography and carry a 10% price premium. AWS sets lifecycle dates for Claude on Bedrock.

## Key quotes
1. "Third-party models are available to you on Amazon Bedrock as “Third-Party Content”." (AWS Service Terms §50.12.1)
2. "Anthropic Services on Amazon Bedrock are sold by Anthropic." (Third-party models terms page, Anthropic)
3. "(a) provide third parties open-ended or automated coding capabilities" (OpenAI Services Agreement – Amazon Bedrock §2.3, a restricted use unless approved)
4. "Internal coding, software development, and cybersecurity use is permitted." (OpenAI Services Agreement – Amazon Bedrock §2.3)
5. "Unlike Amazon Bedrock, where AWS operates the inference stack, Anthropic operates Claude Platform on AWS." (Claude Platform on AWS docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: Bedrock/Vertex/Azure are model-gateway implementations | Bedrock and Claude Platform on AWS keep billing and IAM in the client's AWS account; the model company's terms still apply on top | ✅ confirmed, with the nuance that the model company's restrictions travel with the model |
| Security invariant 6: one pinned provider and plan; in an outage runs queue, no fallback to other terms | Anthropic's docs describe failing over between Claude Platform on AWS, Bedrock and the first-party API, but each is a different contract, processor and capacity pool | ✅ our rule stands: a failover target is a different provider-and-plan row, added only by a human-merged model-map change |
| Security owner question 1: our account and re-billed? | On OpenAI-on-Bedrock, providing "automated coding capabilities" to third parties needs written approval, internal use does not | ⚠️ new evidence for client-held: if the client holds the account, the factory is the client's internal software development; if we hold it and serve clients, it may be a restricted use |
| S-358 (c): indemnities cannot be passed through | AWS's output indemnity does not list third-party models; Anthropic's and OpenAI's own terms govern | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** "contract in the client's cloud": the client enables the model in its own AWS account (Bedrock) or subscribes to the provider's platform through Marketplace (Claude Platform on AWS); spend draws on the client's AWS bill and commitments, access is the client's IAM, and the model company's own terms still apply. Who holds the account also changes how a use is classified: the same coding factory is "internal software development" in the client's account and possibly "automated coding capabilities for third parties" in ours.
- **(b) Lightest adoption:** for AWS clients, the model map's provider row names the route (`bedrock` or `claude-platform-aws`), region or inference profile, and model ID; the run proxy signs requests with a role in the client's account limited to invoking the pinned model (on Claude Platform on AWS, limited to the factory's workspace ARN). Record in the compliance sheet which processor applies (AWS on Bedrock; Anthropic on Claude Platform on AWS) and that Bedrock abuse detection may keep inputs up to 30 days. Never route a client's runs through our AWS account; if a client insists, treat it as a values exception and check the OpenAI-on-Bedrock coding restriction before using those models.
- **(c) Values:** serves **9 The client owns it** (billing, IAM and contract in the client's account), **5 Safe by structure** (IAM role scoped to one model or workspace; no static key) and **3 Seams, not vendors** (same model, different route by configuration). Strains **1 Thin by default**: SigV4 signing is a second proxy adapter, built only for the first client who asks (**Seams vs thin: thin wins**).
