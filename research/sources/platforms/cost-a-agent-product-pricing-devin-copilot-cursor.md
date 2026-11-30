# How agent products price a task: Devin (pricing page, "Usage" and "Enterprise" billing docs: ACUs, sleep, budget tree), GitHub Copilot ("Requests in GitHub Copilot", "GitHub Copilot is moving to usage-based billing", "Updates to GitHub Copilot billing and plans") and Cursor ("Pricing" docs)

> **Source record**
> - **ID:** S-411
> - **Author / org:** Cognition (Devin); GitHub (Copilot docs and changelog); Anysphere (Cursor docs)
> - **Type:** platform/repository (pricing pages, billing docs, changelog posts)
> - **Date:** GitHub changelog 2026-04-27 and 2026-06-01; other pages living, undated; all read 2026-11-30
> - **URL:** https://devin.ai/pricing · https://docs.devin.ai/admin/billing/usage.md · https://docs.devin.ai/admin/billing/enterprise.md · https://docs.github.com/en/copilot/concepts/billing/copilot-requests · https://github.blog/changelog/2026/04/27/github-copilot-is-moving-to-usage-based-billing/ · https://github.blog/changelog/2026-06-01-updates-to-github-copilot-billing-and-plans/ · https://cursor.com/docs/account/pricing
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. Read through a fetch-tool summary, with quotes and key numbers checked against the downloaded page text. Devin's public pricing page gives no ACU definition or per-ACU price, and no Devin page states typical ACUs per task. GitHub's billing docs listing included credits per plan were not opened. Third-party per-ACU prices found in search ($2.00–2.25) were not used.
> - **Cited in:** —
> - **Agenda:** Q4
> - **Content policy:** notes only (copyrighted)

## Summary
In 2026 the three best-known agent products all moved away from **flat per-request or per-session pricing** towards **metered usage at roughly API token rates, inside a plan allowance, with admin budgets**. GitHub said so explicitly: under premium requests "a quick chat question and a multi-hour autonomous coding session can cost the user the same amount", which was "no longer sustainable", so from **2026-06-01** every Copilot plan bills **GitHub AI Credits by tokens (input, output, cached) at each model's API rate**, code review also burns Actions minutes, and admins set enterprise, cost-centre and user-level budgets. Cursor prices third-party models at **API list price** (plus a $0.25/M "Cursor Token Rate" on Teams/Enterprise) and its own models from a weekly pool. Devin bills Enterprise in **ACUs at a contract rate**, meters only active work (sleeps after 5 idle minutes), and blocks new work when a node of its **budget tree** is exhausted. None of the vendors publishes a typical cost per task. The consequence for us: a vendor seat price is not a per-change cost; the cost per change is tokens at API rates whichever door the work comes through.

## Detailed notes

### Devin
- **Public plans (pricing page).** Free $0 (light quota); Pro $20/month; Max $200/month; Teams $80/month with "cost controls with 3 usage tiers"; Enterprise custom (VPC deployment, SCIM, RBAC, teamspace isolation). Paid plans have an allowance refreshed daily and weekly; beyond it, extra usage "is consumed at API pricing". The page does not mention ACUs or typical task usage; cost per message varies with model, task size and complexity, and reasoning required.
- **Enterprise billing.** Enterprise customers are billed in Agent Compute Units (ACUs) at the order-form rate; ACUs are separate from self-serve quota and on-demand credits. ACU cost per session is visible in Session Insights. No per-session ACU cap is described.
- **Budget tree.** Enterprise admins define one account-level limit, shared pools for teams or projects, and child budgets, each with utilisation; per-member monthly limits through usage tiers, IdP group mappings and overrides. Budgets cover cloud sessions, Devin Review, Devin Desktop, Windsurf JetBrains and Devin CLI. When a budget hits its limit, new work billed to it is blocked until an admin raises it, sets a temporary limit, or the monthly window resets. Repository billing rules charge Devin Review on a repo to a chosen budget.
- **What consumes usage.** Planning, context gathering, running code, browser actions; VM time is usually a small share; Windows sessions ~9% more than Linux. No usage while waiting for the user, waiting on a test suite, or setting up and cloning repos, apart from minimal VM cost. Sleep after 5 idle minutes by default (Windows/GPU may use 30; Enterprise can set 5–120). Concurrency depends on plan.
- **Consumption tips.** Clearly scoped tasks with a defined end; specific prompts and short sessions; don't mix unrelated tasks in one session; split large projects into parallel sub-tasks; "Devin Coach" flags inefficient prompts before sending.

### GitHub Copilot
- **Legacy premium requests** (still documented for annual Pro/Pro+ subscribers who stayed on request billing after 2026-06-01):
  - A request is a prompt you send; autonomous actions such as tool calls don't count.
  - **Cloud agent: one premium request per session**, times the model multiplier, plus one per real-time steering comment.
  - Copilot code review: 13 premium requests per review (from 2026-06-01).
  - Pro $10/month with 300 premium requests; Pro+ $39/month with 1,500; extra requests $0.04 each; counters reset monthly with no carry-over.
  - Billing for premium requests began 2025-06-18; cloud agent and Spark moved to dedicated SKUs on 2025-11-01.
- **Usage-based billing (announced 2026-04-27, live 2026-06-01).**
  - Premium request units replaced by **GitHub AI Credits**, consumed by tokens (input, output and cached) at each model's published API rate.
  - The fallback to a cheaper model when allowance runs out is removed; usage is governed by credits and admin budgets.
  - Base plan prices unchanged (Pro $10, Pro+ $39, Business $19/user, Enterprise $39/user); included credits match the plan price in dollars per the announcement, with promotional higher amounts for existing Business ($30) and Enterprise ($70) customers in June–August.
  - Included usage can be pooled across an organisation; budgets at enterprise, cost-centre and user level; when the pool runs out, orgs choose between extra usage at published rates or a spend cap.
  - Code completions and Next Edit suggestions stay included; Copilot code review uses AI Credits **and** GitHub Actions minutes.
  - Stated reason: Copilot has become "an agentic platform" running long multi-step sessions with much higher inference cost.
- **2026-06-01 update.** Additional spending beyond included credits via a budget billed at month end (individual plans may be limited by usage patterns, history and verification); user-level budgets GA, with a universal budget, group overrides and email alerts; "user-level budgets control total usage, not just additional spend". Copilot Max introduced for individuals.

### Cursor
- **Plans.** Free; Plus $8/month (Cursor's own models only); Premium $30 (4× Plus usage; adds Cloud Agents, Automations, Bugbot and third-party models); Super $100 (15×); Ultra $200 (50×); Teams $30/$100/$200 per seat; Enterprise custom with pooled usage.
- **Metering.** One weekly pool for Cursor's own models, shared by Agent, CLI and Cloud Agents ("It refreshes weekly, so one heavy day doesn't use up your month"); beyond the pool, per-model token rates from prepaid credit. Third-party models (Claude, GPT, Gemini) are not in the pool and are billed at API list price per token from the first request on Premium and above.
- **Teams/Enterprise.** Shared prepaid balance and one team spend cap; a **Cursor Token Rate of $0.25 per million tokens** on top of API pricing for eligible third-party models (input, output and cached).
- **Controls.** Auto Top-up threshold; a monthly cap on additional usage. Requests are not downgraded when the pool runs out.
- No average cost per user, task or session is published.

## Key quotes
1. GitHub changelog 2026-04-27: "Today, a quick chat question and a multi-hour autonomous coding session can cost the user the same amount."
2. GitHub changelog 2026-06-01: "As of June 1, all Copilot plans bill based on GitHub AI Credits consumed."
3. GitHub docs, Requests: "Copilot cloud agent uses one premium request per session, multiplied by the model's rate."
4. Devin docs, Enterprise billing: "When a budget reaches its limit, new work billed to those organizations is blocked."
5. Cursor docs, Pricing: "Third-party models like Claude, GPT, and Gemini aren't part of the included pool."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| STATUS Q4 asks for "cost per accepted change"; vendor seat prices are sometimes used as a proxy in sales talk | All three vendors now meter agent work by tokens at API rates or by contract compute units, on top of the seat; no vendor publishes a typical cost per task | ⚠️ seat price is not a per-change cost |
| S-039 / S-041 describe Devin and Copilot agents mainly by capability | Both now carry budget primitives: Devin's budget tree with a hard block, Copilot's enterprise, cost-centre and user budgets | ✅ adds a cost dimension the earlier records lacked |

## Relevance to our framework
- **(a) Pattern:** **allowance + metered overage at token rates + hierarchical budgets that block new work** (account → pool → member), with idle time free and work-in-progress allowed to settle. Vendors converged on it because flat pricing broke under long agent sessions.
- **(b) Lightest adoption:** we don't sell seats or meter usage ourselves. (1) When a client runs lanes through a vendor door (Copilot cloud agent, Devin, Cursor Cloud Agents), the factory reads that vendor's spend per run where an API exposes it and books it against the same work item, so the cost per accepted change is door-agnostic. (2) Mirror the budget tree with what we already have: `ceilings.maxBudgetUsd` per run plus one per-lane monthly cap in the Policy (a new field only when a client names the need); at the cap, the service refuses new runs for that lane and posts one line to the digest, the same refusal shape as `maxRaisedPerDay`. (3) Price our consulting offer on outcomes or a fixed fee plus pass-through tokens, never on a hidden margin per token (the client owns the bill).
- **(c) Values:** serves **2 Doors, not a harness** (cost follows the work item, whatever the door) and **9 The client owns it** (spend lives on the client's own provider and vendor bills); **1 Thin by default** argues against a per-lane budget field until a client asks; **8 Protect human attention**: a budget block must reach one accountable person once, not every requester.
