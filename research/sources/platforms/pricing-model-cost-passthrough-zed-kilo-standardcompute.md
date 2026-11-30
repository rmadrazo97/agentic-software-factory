# How model costs are passed through to the payer: Zed "Pricing" (API list price +10%), Kilo Code "Pricing" (provider rates with no markup, 5% fee on credit purchases) and Standard Compute "Bill AI coding costs to clients" (key per client project)

> **Source record**
> - **ID:** S-528
> - **Author / org:** Zed Industries (code editor); Kilo Code (open-source coding agent and gateway); Standard Compute AS (LLM gateway vendor, Oslo)
> - **Type:** platform/repository (pricing pages and a vendor guide for dev shops)
> - **Date:** pages living, read 2026-11-30 (Zed and Kilo © 2026, no effective dates); Standard Compute "facts verified 2026-10-14"
> - **URL:** https://zed.dev/pricing (+ https://kilo.ai/pricing, https://standardcompute.com/bill-ai-coding-costs-to-clients)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read: Zed and Kilo pages read through a fetch-tool summary, with the markup and fee wording checked in the downloaded page text; Standard Compute read through a fetch-tool summary
> - **Cited in:** —
> - **Agenda:** Q4, Q12
> - **Content policy:** notes only (copyrighted)

## Summary
Three published ways a reseller of model access handles the token bill, which together bracket what a consultancy can do with model costs. **Zed** includes a small credit ($5 on Pro, $10/month) and bills hosted usage beyond it at **"API list price +10%"**, or the user brings their own key and pays the provider directly. **Kilo Code** passes inference through **"at provider rates with no markup"**, but adds a **5% processing fee on one-off credit purchases** (not on invoiced Teams or Enterprise seats) and bills cloud compute separately; BYOK is free. **Standard Compute** tells dev shops to give **each client project its own key on a fixed monthly plan**, quote it as an "AI tooling" line, and either fold it into the price or re-invoice it at cost; its own worked numbers show a busy day costing about **8×** a typical one. Together with OpenRouter's fee (S-488) and Cursor's overage "at cost" (S-526), these set the market range for a token margin: **0% to 10%**, plus small fees.

## Detailed notes

### Zed (pricing page)
- Personal $0: unlimited use with your own API keys or external agents, no hosted AI. Pro $10/month (14-day trial) with $5 of token credits. Business $30 per seat per month, no bundled credits; members pay standard hosted rates or bring their own keys.
- **Overage:** "billed for additional token usage at API list price +10%", charged at month end or every additional $10, whichever first; Pro users can set a spending cap.
- BYOK providers include Anthropic, OpenAI, Google AI, Amazon Bedrock, Mistral, DeepSeek, OpenRouter, Ollama and others; BYOK spend goes straight to the provider.

### Kilo Code (pricing page and FAQ)
- Free extensions; Teams $15 per user per month (usage analytics, shared agents, centralised billing, shared BYOK); Enterprise custom (SSO, audit logs, model and provider limits, private BYOK gateway).
- **Inference:** "Provider rates are passed through without markup; processing fees and cloud compute are separate costs." **5% processing fee** on one-off top-ups (a $20 credit costs $21), non-refundable; not applied to Teams/Enterprise seat subscriptions or invoice, wire or ACH payments.
- Optional prepaid "Kilo Pass" ($19, $49, $199 a month) with bonus credits up to 50%. Cloud compute per second: code review $0.33/hour, cloud agent $0.60–1.20/hour.

### Standard Compute, "Bill AI coding costs to clients" (vendor guide for dev shops, verified 2026-10-14)
- **Recommendation: one API key per client project** on a fixed monthly plan; the plan price is an "AI tooling" line in the quote; spend tracked per project and capped by the plan.
- Options: fold the known cost into a fixed price or day rate; re-invoice at cost as a separate line; or add the client as a billing client so the client pays directly. No markup advised (its own pay-as-you-go carries a 7.5% fee).
- Numbers (its own estimates, Claude Sonnet 5.5 at list price): a typical active developer day $3.67, a busy day $29.55 (about 8×); two developers at typical use about $146/month. Estimates are from OpenCode, Kilo, Cline and Roo; Claude Code and Codex "may differ", so test a week before quoting.
- Risks: the plan is a hard ceiling (HTTP 402 mid-sprint when exhausted); a shared project key means one shared budget; its EU setting limits where inference runs but is not full EU data residency.

## Key quotes
- "Once you use up your included monthly credits, you'll be billed for additional token usage at API list price +10%." (Zed)
- "Provider rates are passed through without markup; processing fees and cloud compute are separate costs." (Kilo FAQ)
- "The plan is a hard ceiling." (Standard Compute)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Model access: "We do not resell, link billing or mark up; our fees are never indexed to token spend" | Zed marks up 10%, Kilo 0% plus a 5% payment fee, Standard Compute advises at cost; a no-markup, client-paid stance is within market practice | ✅ consistent |
| Cost design: "Each run has a hard dollar cap"; per-month cap | Standard Compute's plan-as-ceiling works the same way per project, and shows a busy day at about 8× a typical day | ✅ consistent (supports caps sized with headroom) |
| Model access: OpenRouter fee 5% from credits bought at 5.5% above an allowance (S-488) | Kilo's 5% fee on credit purchases is the same order | ✅ consistent |

## Relevance to our framework
Informs model access, the cost design and the Method layer's pricing.
- **(a) Pattern:** model cost is either **passed through at cost or a thin margin (0–10%)**, or paid directly by the user on their own key. The cleanest practice for a services firm is **one key per client project with a hard ceiling**, quoted as its own line.
- **(b) Lightest adoption:** we already do the cleanest version: the client owns the account, one factory per client, a workspace key per factory, a merged monthly cap (model access, cost design). Add one proposal line: "Model spend: on your own account, capped at $X a month, estimated from the readiness assessment's replay", with the 8× busy-day spread stated as the reason for headroom. No new surface; no markup line ever appears on our invoice.
- **(c) Values:** serves *the client owns it* and *seams, not vendors* (BYOK keeps the route swappable). Strains our cash flow only in that we earn nothing on model spend, which is the intended trade: fees indexed to tokens would reward spend, against *protect human attention* and the cost design.
