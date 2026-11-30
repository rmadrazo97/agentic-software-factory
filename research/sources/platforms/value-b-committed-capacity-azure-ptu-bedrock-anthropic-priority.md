# Buying predictability with commitments: Microsoft Foundry "Provisioned throughput billing and cost management" (PTU hourly vs Azure Reservations), Amazon Bedrock "Increase model invocation capacity with Provisioned Throughput", and Anthropic "Service tiers" (Priority Tier commitments, now legacy)

> **Source record**
> - **ID:** S-509
> - **Author / org:** Microsoft (Microsoft Learn, Foundry docs); Amazon Web Services (Bedrock user guide); Anthropic (Claude Platform docs)
> - **Type:** platform/repository (billing and capacity docs)
> - **Date:** Microsoft article dated 2026-05-22, updated 2026-11-24; AWS and Anthropic pages living, undated
> - **URL:** https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/provisioned-throughput-billing (reached from …/ai-foundry/openai/how-to/provisioned-throughput-onboarding) · https://docs.aws.amazon.com/bedrock/latest/userguide/prov-throughput.html · https://platform.claude.com/docs/en/api/service-tiers
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Microsoft and Anthropic pages (returned as source markdown); AWS overview page read in full, but its sub-pages (supported models, pricing per model unit) were not opened, so whether Claude models on Bedrock support Provisioned Throughput is not established here. No PTU or model-unit prices are recorded: all three pages point to sales or pricing calculators.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
The cloud and model providers' answer to unpredictable token bills is to **sell reserved capacity, not tokens**: you pay per hour for a block of throughput whether you use it or not, and a **term commitment** (1 month or 1 year on Azure; 1 or 6 months on Bedrock; 1, 3, 6 or 12 months for Anthropic's Priority Tier) buys a discount. That converts variable spend into a fixed monthly line, but moves the risk to the buyer: unused capacity is still billed, demand above the reservation spills to hourly or standard rates, reservations do not guarantee capacity, and cancelling may cost a fee. Anthropic has **stopped selling** Priority Tier commitments (existing contracts run to term). For a small client with bursty agent lanes, reserved capacity is the wrong tool; the honest way to smooth the bill is a cap plus a forecast band (cost design), while the fixed part of the monthly cost is our fee and seats.

## Detailed notes

### Microsoft Foundry provisioned throughput (PTU) billing
- **PTUs** are generic units of model processing capacity. A deployment holds its PTUs and is **billed hourly whether or not it handles requests**; billing is on deployed capacity, not tokens. PTU quota is shared across supported models in a region and deployment type.
- **Hourly billing:** $/PTU/hour × PTUs, prorated (a 15-minute deployment pays a quarter hour); resizing changes billing immediately; deployments cannot be paused, billing stops only on deletion. Microsoft says hourly is for benchmarking or short events, **not production**: reservations are cheaper, and scaling down then up risks not getting capacity back.
- **Azure Reservations:** commit to a fixed number of PTUs for a **1-month or 1-year term** for a discounted effective rate (discount varies by model family and term). Reservations are a billing discount only: they **do not reserve capacity**, so create deployments first, then buy the reservation. Deployed PTUs above the reservation are billed hourly; reserved PTUs not deployed are unused coverage. Scope can be changed at any time without penalty; cancellation and exchange may incur fees; exchanges reset the term. Global reservations cover Global deployments in any region.
- **Monitoring:** reservation utilisation (100% = fully used), amortised cost views and chargeback reports through Microsoft Cost Management; auto-renewal optional.
- Pre-August-2024 customers may still be on an older "Commitment model".

### Amazon Bedrock Provisioned Throughput
- Buy **Model Units** (each gives a set number of input and output tokens per minute) at an hourly price that depends on the model, the number of units and the **commitment**: none (delete any time), **1 month** or **6 months** (cannot delete before the term ends); longer terms get a bigger discount. Billing runs until the Provisioned Throughput is deleted.
- Required for custom (fine-tuned) models. Per-unit throughput and prices come from the AWS account manager.

### Anthropic service tiers (legacy)
- Page marked "Service tiers are legacy"; **Priority Tier capacity commitments are no longer available for purchase**; existing commitments run to their end date; guaranteed capacity now goes through sales.
- A Priority Tier commitment was input and output tokens per minute, a **duration of 1, 3, 6 or 12 months** and a specific model version; it targeted 99.5% uptime; requests beyond the committed capacity fell back to the standard tier. Cache reads burned 0.1 token per token, 5-minute cache writes 1.25, 1-hour cache writes 2.0; US-only inference 1.1 on Claude 4.6 and later.
- `service_tier: "auto"` (default) used Priority capacity when available; `"standard_only"` avoided it; the response `usage.service_tier` shows which tier served the request.
- Related, recorded elsewhere: per-tier monthly spend caps and customer-set spend limits on the Claude API (see the existing terms records on workspaces and spend limits).

## Key quotes
1. Microsoft: "you're charged for it hourly whether or not the deployment is handling requests." (How PTU billing works)
2. Microsoft: "Purchasing a reservation doesn't reserve capacity on the service." (Key reservation facts)
3. AWS: "The longer the commitment duration, the more discounted the hourly price becomes." (Provisioned Throughput overview)
4. Anthropic: "Priority Tier capacity commitments are no longer available for purchase." (Service tiers, warning)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost: "No model is ever free"; caps bound use on flat-rate plans, not money | Reserved capacity is a flat hourly charge: marginal tokens look free inside it, but unused hours are still paid | ⚠️ add: on reserved capacity, the cap bounds use, and the reservation itself is a fixed cost line that should appear in the all-in monthly figure |
| Model-access: the cloud route (Bedrock, Foundry, etc.) is an equal option | All three routes offer pay-per-token by default; commitments are optional, and Anthropic's direct one is gone | ✅ consistent; commitments are not needed to use the route |
| Cost: monthly cap sized at 120% of the measured month after 30 days | Providers size reservations to deployed, measured capacity, never before it | ✅ same "measure first, then commit" order |

## Relevance to our framework
- **(a) Pattern:** **measure first, then commit**: providers only sell discounts against a measured, steady load, and the buyer carries idle-capacity and overflow risk. Variable spend becomes fixed only by paying for headroom.
- **(b) Lightest adoption:** default every client to pay-per-token on their own key with the cost design's cap. Mention reserved capacity in the model-map notes only for a client whose lanes have run steady for three months (the band from S-508 narrow), and then record the reservation as a fixed line in the all-in monthly figure. Smooth what the client sees through **our** fee (fixed monthly) and the model-spend cap (bounded), not by buying capacity on their behalf.
- **(c) Values:** serves **3 Seams, not vendors** (a reservation is provider configuration, no change to lanes) and **9 The client owns it** (any commitment is the client's contract, in their account). Buying capacity for a client we have not measured would break **1 Thin by default**.
