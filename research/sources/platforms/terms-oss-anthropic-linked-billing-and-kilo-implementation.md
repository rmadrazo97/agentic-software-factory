# Linked billing on the Claude Platform (announcement + "Offer linked billing in your platform" help article) and Kilo Code's implementation ("Using Claude linked billing and sign-in with Kilo Code")

> **Source record**
> - **ID:** S-472
> - **Author / org:** Anthropic (Claude Platform); Kilo Code (docs)
> - **Type:** platform/repository (product announcement and documentation)
> - **Date:** announcement 2026-11-17; help article "updated this week" (read 2026-11-30); Kilo docs undated (read 2026-11-30)
> - **URL:** https://claude.com/resources/articles/linked-billing-on-claude-platform (+ https://support.claude.com/en/articles/18467110, https://kilo.ai/docs/ai-providers/claude-linked-billing read from the full-docs dump at https://kilo.ai/docs/llms.txt)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the help article and the Kilo page; 🟡 the announcement was read up to its customer quotes, and the page was cut off there
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
Linked billing (beta since 2026-11-17) is Anthropic's sanctioned answer to "the customer should pay for Claude, but a platform runs it". The customer links their **Claude Console organisation** to the platform's OAuth app through Anthropic's hosted flow. The platform holds a connection ID, not a key, and marks each request as customer-paid or platform-paid. Requests run in the platform's own organisation, so the customer's retention, IP allowlist and encryption settings do not apply. Claude subscription plans (Pro through Enterprise) **cannot** be linked; only directly billed API organisations can. Kilo Code shows the pattern in production: one org-level link pays for every member's Claude requests and for Kilo's own automation, with no fallback to Kilo credits.

## Detailed notes
**Announcement (2026-11-17)**
- Problem: paying for Claude on a third-party platform has meant sharing an API key, which works like a password.
- With linked billing:
  - No key changes hands. Platforms see per-customer usage (request count, tokens, models) in the Console or the Usage and Cost Analytics API.
  - Platforms choose per request who pays.
  - Customers draw on their existing Anthropic commitment or pay as they go, link once per organisation, set a monthly spend limit per platform, see spend per platform and can unlink at any time.
- Launch platforms include Factory, Harness, Kilo Code, Linear, Railway, Ramp, Tines and Warp, among others.

**Help article ("Offer linked billing in your platform")**
- *Scope:*
  - Covers `/v1/messages` and `/v1/chat/completions`. Batches and Managed Agents are not covered yet. Customer-paid requests cannot use billable code execution.
  - Cannot link: customers who reach Claude through Bedrock, Vertex AI or Foundry; Claude subscription plans (Pro, Max, Ultra, Team, Enterprise); Console orgs billed through a cloud marketplace.
- *Data plane:*
  - Requests run in the platform's organisation, and content is handled under the platform's agreement with Anthropic.
  - The customer's IP allowlists, encryption keys and retention settings do not apply.
  - All linked customers share the platform's rate limits, model access and service tier.
- *Setup:*
  - Create an OAuth app in the Console with "Bill and link to organizations", accept the Linked Billing Terms, and set up client authentication and an operator service account.
  - Create one user profile per paying customer org. Send the profile ID, the billing beta header and `billing_policy.bill_to: user_profile` on customer-paid requests.
  - New apps start in testing: up to 10 test users at ≤ $50 a month each. Unless invoiced, the platform verifies its domain and Anthropic reviews the app.
- *Approval:*
  - Only an Admin or Billing role can approve. One approval covers the whole org and survives the approver leaving.
  - The customer manages links on a "Linked platforms" page and can set a spend limit there.
- *Failure:*
  - Anthropic does not notify the platform of an unlink. The platform finds out from a 403 on the next customer-paid request.
  - Unlinking stops new calls within about 10 seconds; calls already running finish and are billed to the customer.
  - If a customer cannot be billed, the request is refused.
  - Platforms may keep customer API keys during migration, then must delete them and tell the customer.

**Kilo Code implementation**
- Two separate options:
  - *Linked billing:* Anthropic bills the user's Claude API organisation for requests through the Kilo Gateway.
  - *Sign in with Claude:* login only; it does not change who pays.
- A callout warns that linked billing is API pricing only; Claude Pro and Max subscriptions do not qualify.
- *Personal link:* pays for the user's own requests. It replaces any Anthropic key saved on their personal BYOK page.
- *Organisation link:* set by owners and admins. It pays for every member's Claude requests **and** Kilo services such as Code Reviews.
- Kilo charges no credits for these requests. If Anthropic declines billing the request fails, and Kilo does **not** fall back to Kilo credits.
- Kilo restates that requests run in Kilo's Anthropic organisation, so the customer's retention and encryption settings do not apply.

## Key quotes
- "Your platform holds a connection ID, not a key." (help article, How linked billing works)
- "Claude subscription plans (Pro, Max, Ultra, Team, and Enterprise) can't be linked" (help article, What linked billing covers)
- "Requests run in your platform's organization, not the customer's." (help article)
- "If Anthropic declines billing, the request fails. Kilo does not fall back to Kilo credits." (Kilo docs, Billing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| The factory's key and provider workspace are dedicated (cost) | Linked billing gives each customer org a separate billing link and spend limit, but requests run in the platform's org and share its rate limits | ⚠️ differs: billing is per customer, but rate limits and data settings are the platform's |
| Values never enter manifests, model context or logs (identity) | A connection ID replaces the stored key | ✅ consistent: fewer secrets to hold |

## Relevance to our framework
- **Pattern:** a platform-hosted factory can let the **client pay Anthropic directly** without holding the client's key. Per request, it marks who pays; the client caps spend per platform; there is no silent fallback to the platform's own billing.
- **Lightest adoption:** none for the self-hosted default. There the client's own Console key in the client's own proxy is simpler and keeps the client's ZDR and retention settings, which linked billing does not. If we ever run a hosted multi-client factory, add `plan: linked` as one model-map value: the proxy injects the connection's profile ID instead of a key, and `monthlyBudgetUsd` mirrors the client's Console limit.
- **Values:**
  - *The client owns it* is served for billing and spend but strained for data: retention and encryption follow our org, not theirs, so it needs the compliance sheet.
  - *Safe by structure* is served: no stored key.
  - *Thin by default* argues for deferring it until a hosted client names the need.
