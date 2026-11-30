# Anthropic on Claude subscriptions in third-party harnesses: Claude Code "Legal and compliance" (Authentication and credential use; offering Claude Code in products), Consumer Terms §3.7, the Agent SDK plan articles, and the January 2026 enforcement

> **Source record**
> - **ID:** S-471
> - **Author / org:** Anthropic (docs, help centre, terms; post by Thariq Shihipar, Claude Code team) + press coverage (The Register, VentureBeat)
> - **Type:** platform/repository (terms and product documentation), with one social post and two news articles as context
> - **Date:** legal-and-compliance page undated (read 2026-11-30); Consumer Terms effective 2025-10-08; "Use the Claude Agent SDK with your Claude plan" dated 2026-10-30 (updates of 2026-06-15 and 2026-10-07); "Monthly API credits" article undated ("updated over a week ago"); X post 2026-01-09; VentureBeat 2026-01-09; The Register 2026-02-20
> - **URL:** https://code.claude.com/docs/en/legal-and-compliance (+ https://www.anthropic.com/legal/consumer-terms, https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan, https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans, https://x.com/trq212/status/2009689809875591565 read via api.fxtwitter.com, https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access, https://venturebeat.com/technology/anthropic-cracks-down-on-unauthorized-claude-usage-by-third-party-harnesses)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the legal-and-compliance page (Markdown version) and both support articles; 🟡 the Consumer Terms were read only for §3.7 through a summarising fetcher; the X post's first tweet was read verbatim, the rest of the thread only as a Thread Reader summary; the two news articles were read through a summarising fetcher, so their dates and attributions come from that extraction
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic draws a hard line between **subscription OAuth** (Free, Pro, Max, Ultra, Team, Enterprise) and **API keys**. OAuth sign-in is for "ordinary use" of Claude Code and Anthropic's own apps; anyone building a product or service, including on the Agent SDK, must use a Console API key or a cloud provider (Bedrock, Google's Agent Platform, Foundry). Third parties may not offer Claude.ai login, route requests through users' plan credentials, or hold Claude.ai credentials or session tokens. Two things stay allowed: a customer's own API keys used by its own authorised users, and an end user signing in to the **unmodified Claude Code binary** with their own subscription, even when a platform hosts that binary. Enforcement started on 2026-01-09 with server-side checks against tools that spoofed the Claude Code client. The docs were made explicit in February 2026, and OpenCode removed its built-in Claude Pro/Max login in response.

## Detailed notes
**Legal and compliance page (code.claude.com)**
- *License:* Claude Code falls under the Commercial Terms for Team, Enterprise and API users, and the Consumer Terms for Free, Pro, Max and Ultra users.
- *Can customers offer Claude Code in their products?* Preinstalling or running Claude Code in a product or service (the page names hosted sandboxes and agent infrastructure) requires the Commercial Terms and two conditions:
  1. The binary runs as published, and no built-in authentication method may be removed or restricted, including Claude-account sign-in and the user's own API key.
  2. The platform may not pay for, resell or intermediate Claude usage for its end users. Each end user authenticates with their own Anthropic API key, Claude plan credentials or cloud-provider credential and is billed directly.
- *Name and logo:* a product may say in plain text that it runs Claude Code. It may not use the Claude Code or Anthropic names or logos in its own product name or logo, or imply that Anthropic endorses it.
- *Usage policy:* advertised Pro/Max/Ultra limits assume "ordinary, individual usage" of Claude Code and the Agent SDK.
- *Authentication and credential use:*
  - OAuth is only for subscribers and supports ordinary use of Claude Code and native Anthropic apps.
  - Developers building products, the Agent SDK included, use API keys from the Claude Console or a supported cloud provider.
  - No third-party "Claude.ai login", no routing through Free/Pro/Max/Ultra credentials on users' behalf, and no collecting, storing or intermediating Claude.ai credentials or session tokens. Sign-in must complete through Anthropic's own flow.
  - **Not restricted:** a customer setting its own API key or cloud credential in a dev environment, secrets manager or machine image for its own authorised users, as long as usage bills to the key owner and is not resold. Also not restricted: an end user signing in to the unmodified binary with their own subscription, including on a hosting platform.
  - Anthropic may enforce "without prior notice".
- *Compliance:* a BAA covers Claude Code only in the HIPAA configuration (Enterprise) or with ZDR. Cloud sessions, Remote Control and Claude Code routed through a third-party cloud or gateway are not covered.

**Consumer Terms (effective 2025-10-08), §3.7:** automated or non-human access ("bot, script, or otherwise") is prohibited, except through an Anthropic API key or where Anthropic explicitly permits it. The Register reports that this clause dates from February 2024 and has not changed since.

**Support articles on plans and the Agent SDK**
- *"Use the Claude Agent SDK with your Claude plan"* (2026-10-30):
  - A planned change would have moved Agent SDK and `claude -p` use onto a separate monthly credit from 2026-06-15. On that date Anthropic **paused** it: Agent SDK, `claude -p` and "third-party app usage" still draw from subscription limits.
  - Update of 2026-10-07: Max, Ultra and Team plans now include monthly API credits for the API, Managed Agents, and the Agent SDK and `claude -p` when run with an API key from the linked Console org. Signed in with the plan, the SDK still draws on subscription limits.
- *"Monthly API credits for Max, Ultra, and Team plans":*
  - Amounts: Max $100, Ultra $200, Team $20 per Standard seat and $100 per Premium seat, pooled and capped at $500 a month. Free, Pro and Enterprise are not eligible.
  - The credit goes to one linked Console organisation. Every API key in that org shares the balance.
  - It covers the API, Batches, Managed Agents and the Agent SDK. It does not cover interactive Claude Code, extra usage, Bedrock, Vertex or Foundry, or "Claude usage in third-party apps that's billed through linked billing".
  - It does not roll over. When it runs out, requests stop unless the org has bought credits or turned on auto-reload. Usage is never charged to the plan.

**Enforcement (January 2026)**
- *Thariq Shihipar, 2026-01-09:* Anthropic had "tightened our safeguards against spoofing the Claude Code harness" the day before, after accounts were banned for tripping abuse filters through third-party harnesses on subscriptions.
  - Per the Thread Reader summary, the rest of the thread gives the reasons: such harnesses are against the ToS and send traffic without Claude Code's telemetry, which makes rate-limit and ban support hard.
  - The thread also says the supported way to use Claude in your own tools is the API, that the OAuth screen would become clearer, and that known bans were lifted.
- *VentureBeat (2026-01-09):*
  - OpenCode had spoofed Claude Code's client identity to use subscriptions.
  - xAI staff separately lost Claude access through Cursor, under the Commercial Terms' competing-products clause.
  - OpenCode's Dax Raad said OpenCode would work with OpenAI so Codex subscribers could use their plans in OpenCode.
  - Context figures: Max is $200 a month flat; a Hacker News commenter estimated heavy monthly use at over $1,000 at API rates.
- *The Register (2026-02-20):*
  - Anthropic revised its legal and compliance page that week. At the time the page said Free/Pro/Max OAuth tokens in any other product, the Agent SDK included, are "not permitted". The current wording, quoted above, is softer.
  - An OpenCode commit of 2026-02-19 citing "anthropic legal requests" removed Claude subscription support. The Register says it removed Claude API keys too; OpenCode's current docs still list Anthropic API keys (see S-474).
  - OpenAI's Thibault Sottiaux publicly endorsed using Codex subscriptions in third-party harnesses.

## Key quotes
- "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf." (legal-and-compliance, offering Claude Code in products)
- "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." (legal-and-compliance, Authentication and credential use)
- "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." (legal-and-compliance, Acceptable use)
- "Yesterday we tightened our safeguards against spoofing the Claude Code harness after accounts were banned for triggering abuse filters from third-party harnesses using Claude subscriptions." (Thariq Shihipar on X, 2026-01-09)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Lane runs use metered commercial terms; flat-rate plans only bound use (cost) | Subscription OAuth is for ordinary individual use; products and automation must use API keys or a cloud provider | ✅ confirmed, and sharper: a factory service may not route runs through a person's Claude plan at all |
| Consumer plans (Free, Pro, Max, Ultra) are on different terms (S-356) | Same split: Consumer Terms for Free/Pro/Max/Ultra, Commercial Terms for Team/Enterprise/API | ✅ confirmed |
| No fallback to other terms in an outage (security 6) | Not addressed | — |

## Relevance to our framework
- **Pattern:** the provider decides who may hold the model contract. For Anthropic, a hosted factory either calls the API on a key the client owns (or on our own key under the Commercial Terms, without reselling), or runs the **unmodified** Claude Code binary signed in by the end user. It never stores a person's Claude.ai credentials.
- **Lightest adoption:** keep the current rule (`provider and plan` in the model map; the proxy injects one dedicated key). Add one fixed check to the compliance sheet: Anthropic plans are always `api` or `cloud` for lane runs, never `subscription`. A run whose runner pins the `claude-agent-sdk` harness gets an API key or a cloud credential and nothing else. No new field.
- **Values:**
  - *Seams, not vendors* holds: provider and plan stay deployment config.
  - *The client owns it* is served when the key is the client's own.
  - *Safe by structure* is served because OAuth session tokens never enter the credential registry.
  - Strains *doors, not a harness*: a person's personal Max plan cannot power a factory run, even though their own local Claude Code can still reach the factory through the MCP door.
