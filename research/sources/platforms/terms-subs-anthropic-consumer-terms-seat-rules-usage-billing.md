# Anthropic Consumer Terms of Service (+ Help Center: Team and Enterprise seat rules, Claude Code with Pro/Max/Ultra and with Team/Enterprise, Enterprise billing, usage credits, monthly API credits, linked billing)

> **Source record**
> - **ID:** S-480
> - **Author / org:** Anthropic
> - **Type:** platform/repository (terms of service + official help-centre articles)
> - **Date:** Consumer Terms effective 2025-10-08; help articles undated (living, read 2026-11-30)
> - **URL:** https://www.anthropic.com/legal/consumer-terms ; Help Center (support.claude.com, read as `.md`): 11145838 "Use Claude Code with your Pro, Max, or Ultra plan"; 11845131 "Use Claude Code with your Team or Enterprise plan"; 9266767 "What is the Team plan?"; 12004354 "Purchase and manage seats on Team plans"; 13393991 "Purchase and manage seats on Enterprise plans"; 11526368 "How am I billed for my Enterprise plan?"; 12005970 "Manage usage credits for Team and seat-based Enterprise plans"; 17154008 "Monthly API credits for Max, Ultra, and Team plans"; 18467110 "Offer linked billing in your platform"
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Consumer Terms sections 1–3 and 6 read; articles 11145838, 11845131, 12004354, 17154008, 18467110 read in full; 9266767, 13393991, 11526368, 12005970 read in the seat, billing and usage-credit sections
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
The Consumer Terms (Free, Pro, Max, Ultra) forbid sharing login information or making the account available to anyone else, and forbid access "through automated or non-human means, whether through a bot, script, or otherwise" except via an API key or where Anthropic explicitly permits it (S-479 documents such permissions for Claude Code). On Team and Enterprise every seat is assigned to **one named individual**: no shared logins, no routing work through another member's account to use their remaining usage, and seat reassignment is "not designed for rotating one seat among several active users". Usage differs by plan: Pro and Max have a five-hour session limit plus a weekly limit (shared between Claude and Claude Code); Team seats have included limits plus optional usage credits at API rates; current **usage-based Enterprise** seats include **no** usage, and every token is billed at standard API rates. Max, Ultra and Team plans include monthly API credits (Max $100, Ultra $200, Team $20/$100 per seat pooled up to $500) usable for the API and the Agent SDK, but not for interactive Claude Code. A beta "linked billing" lets a platform bill a customer's Console organisation directly, but subscription plans cannot be linked.

## Detailed notes

### Consumer Terms (effective 8 Oct 2025)
- Scope: Claude.ai, Claude Pro and other individual services. The Commercial Terms govern API keys, the Console and offerings referencing them; "this does not include Claude.ai or Claude Pro use for individuals or entities".
- §2 Account: may not share login information, API key or credentials, or make the account available to anyone else; the user is responsible for all activity. Accounts on an employer's email domain may be linked to the organisation's enterprise account and monitored by its admin.
- Evaluation access is for personal, non-commercial use only.
- §3 Prohibited uses include: developing competing products or reselling the Services; and, except via an Anthropic API key or where explicitly permitted, accessing the Services through automated or non-human means (bot, script or otherwise); bypassing protective measures.
- §6 Subscriptions auto-renew; features may change; Anthropic may suspend or terminate access without notice for breach.

### Claude Code with Pro, Max or Ultra (11145838)
- One subscription covers Claude apps and Claude Code (terminal and IDE). An `ANTHROPIC_API_KEY` in the environment overrides the subscription and bills at API rates.
- Limits: Pro and Max have a **five-hour session limit and a weekly limit**; Ultra has a weekly limit, and verified Ultra accounts have no five-hour limit; Max and Ultra add a separate weekly limit for Fable. Limits are shared across Claude and Claude Code. A small capped "wrap-up allowance" lets an in-progress response finish.
- At the limit: upgrade, enable usage credits, switch to a Console account with API credits, or wait. Monthly API credits included with Max/Ultra cannot be used in Claude Code.

### Claude Code with Team or Enterprise (11845131)
- Claude Code is included with every Team seat; Premium seats give more usage. New and self-serve Enterprise plans include Claude Code in the single Enterprise seat; older Enterprise plans need a Chat + Claude Code or Premium seat.
- Usage-based Enterprise (incl. self-serve): no per-seat usage limits; usage billed at API rates. Team and seat-based Enterprise: optional usage credits after the included limit. Team plan monthly API credits cannot be used in Claude Code.
- Org skills and plugins sync into Claude Code after sign-in (v2.1.273+).

### Team plan (9266767, 12004354)
- Minimum two members. Standard seats $25/month monthly or $20/month annually; Premium $125/month monthly or $100/month annually. Includes SSO, domain capture, JIT provisioning, role-based permissions, org and (where available) per-user spend caps, monthly API credits.
- Seats: Standard and Premium mixed within an allocation; Owners buy seats, Admins reassign tiers. Reductions take effect at renewal.
- **Who can use a seat:** each seat is assigned to one named individual and only that person may use it; no sharing credentials; no routing work through another user's account to use their remaining usage; unused usage is not transferable; reassignment is for joiners, leavers and role changes, not rotation. For more capacity, move the user to Premium or turn on usage credits.

### Enterprise plan (13393991, 11526368)
- Single Enterprise seat on new contracts; **minimum 20 seats**; priced per user per month, billed annually; self-serve seats cannot be removed mid-term.
- The seat fee covers access (web, desktop, mobile, Claude Code, Cowork) but **no usage**: every token is billed at standard API rates (self-serve: prepaid credits; US-only inference 1.1x on newer models).
- Same named-individual rule for every Enterprise seat type, plus: users can't use another user's account to get around their own spend or usage limits.

### Usage credits (12005970)
- Team and seat-based Enterprise Owners can enable usage credits so members keep working past the seat limit, billed at standard API rates; Team owners prepay with optional auto-reload and an org-wide monthly spend limit (per-user limits where available). Not applicable to usage-based Enterprise.

### Monthly API credits (17154008)
- Max $100, Ultra $200, Team $20 per Standard and $100 per Premium seat, pooled and capped at $500/month; not Free, Pro or Enterprise. Claimed by linking one Console organisation; credits refresh monthly and do not roll over.
- Covered: Messages and Batches API, Console Playground, Managed Agents, **the Claude Agent SDK**. Not covered: interactive Claude Code (terminal, IDE, desktop, web), extra usage, cloud providers, linked-billing usage. Everyone with an API key in the linked organisation draws from the balance; workspace spend limits control it.

### Linked billing (18467110, beta)
- A platform creates a Console OAuth app; a customer's Admin or Billing user links its Console organisation; the platform holds a connection ID, never the customer's key; Anthropic bills the customer per request marked customer-paid. Covers `/v1/messages` and `/v1/chat/completions`, not Batches or Managed Agents.
- **Claude subscription plans (Pro, Max, Ultra, Team, Enterprise) cannot be linked**, nor cloud-provider or marketplace-billed organisations. Requests run in the platform's organisation and under its agreement; customers set monthly spend limits and can unlink at any time.

## Key quotes
1. "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else." (Consumer Terms §2)
2. "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise." (Consumer Terms §3, prohibited uses)
3. "Each seat on a Team plan is assigned to one named individual, and only that person may use it." (12004354)
4. "It isn't designed for rotating one seat among several active users." (12004354 and 13393991)
5. "Claude subscription plans (Pro, Max, Ultra, Team, and Enterprise) can't be linked" (18467110)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/cost: "On a flat-rate plan the caps count at list price" | Correct for Pro/Max/Team seats (included usage). Current usage-based Enterprise seats are not flat-rate: all usage is billed at API rates | ⚠️ add: Enterprise seats bill per token |
| S-356: consumer plans are on different terms and may be used for training | Consumer Terms cover Free/Pro/Max/Ultra; this record did not re-check the training clause | ✅ consistent (not re-verified here) |

## Relevance to our framework
Our verdicts (from the text above):

| Pattern | Verdict |
|---|---|
| A company buys Team (2+) or Enterprise (20+) seats, one per named person, each used in that person's own Claude Code against our doors | **Allowed** |
| A Team/Enterprise seat assigned to a "factory bot" identity that runs lanes for everyone | **Not allowed / at best unclear**: seats are for one named individual; no documented service-account seat |
| Several people share one Pro/Max login, or one seat rotates among active users | **Not allowed** (Consumer Terms §2; seat rules) |
| Routing work through a colleague's seat to use their remaining limit | **Not allowed** (seat rules) |
| A Pro/Max login driven by scripts or bots outside Claude Code's documented automation | **Not allowed** (Consumer Terms §3) |
| Factory lanes paid from a Max/Ultra/Team plan's monthly API credits through a Console API key and the Agent SDK | **Allowed** (credits explicitly cover the Agent SDK), capped at $100–$500/month |
| Enterprise seats as a cheap flat rate for heavy agent use | **Not applicable**: usage-based Enterprise bills every token at API rates |
| A client's Console organisation linked to our platform so it pays its own factory usage | **Allowed (beta, Console orgs only)**; requests run under our organisation's agreement, which strains "the client owns it" |

- **(a) Pattern:** "one seat = one named human; machines use keys". The plan's bundled API credits are the sanctioned bridge from a subscription to automation.
- **(b) Lightest adoption:** a deployment-checklist line: lanes use a Console key in a dedicated workspace (docs/cost already wants this); if the client has Max/Team plans, link that workspace's organisation to claim the monthly API credits. No new code.
- **(c) Values:** serves *the client owns it* and *safe by structure*; tempers the owner's seat-based plan: seats cover people's `session` work and Anthropic-hosted features (scheduled tasks, Code Review), not the factory's autonomous lanes.
