# GitHub: Terms of Service (account requirements, machine accounts), Copilot seats and AI-credit billing, Copilot CLI in GitHub Actions (PAT vs `GITHUB_TOKEN`), and Copilot SDK authentication (per-user OAuth, server-to-server, BYOK)

> **Source record**
> - **ID:** S-483
> - **Author / org:** GitHub (Microsoft)
> - **Type:** platform/repository (terms of service + official docs)
> - **Date:** GitHub Terms of Service effective 2026-04-27; docs undated (living, read 2026-11-30)
> - **URL:** https://docs.github.com/en/site-policy/github-terms/github-terms-of-service ; https://docs.github.com/en/copilot/concepts/billing/organizations-and-enterprises ; https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing ; https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/usage-limits ; https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/copilot-cli-in-github-actions ; https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/automate-with-actions ; https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli-in-actions ; https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate ; https://docs.github.com/en/copilot/how-tos/copilot-sdk/setup/github-oauth ; https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/server-to-server-tokens ; https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent (all fetched as markdown through docs.github.com's article API)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: ToS section B (account terms) read; the Copilot billing, CLI-in-Actions and SDK auth pages read in full or nearly; cloud-agent page read in the availability and limits sections; the Copilot product-specific terms and the multi-tenancy / backend-services SDK pages were not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (GitHub Terms of Service are CC0-1.0 per the `LICENSE.md` of the github/site-policy repo, checked 2026-11-30, but only paraphrase and short quotes are used here)

## Summary
GitHub is the most permissive of the four providers for factory use, and the most explicit. Its Terms require a human to create each account and forbid shared logins, but they **permit machine accounts**: an account a responsible human sets up "used exclusively for performing automated tasks", which several people may direct. Copilot is sold per seat (Business $19, Enterprise $39 per user/month), with usage measured in **AI credits** pooled across the organisation. For automation the docs offer three sanctioned routes: (1) a PAT, billed to that user's seat; (2) the Actions `GITHUB_TOKEN` in an organisation repository, **metered directly to the organisation** with no individual seat; (3) for any other service, a GitHub App installation token with the "Copilot Requests" permission, billed to the organisation. The Copilot SDK also lets third-party multi-user apps run on **each user's own Copilot subscription** through OAuth, the reverse of Anthropic's rule.

## Detailed notes

### Terms of Service, B. Account terms (effective 27 Apr 2026)
- A human must create the account; accounts registered by bots or automated methods are not permitted.
- **Machine accounts** are permitted: set up by an individual human who accepts the Terms on its behalf, gives a valid email and is responsible for its actions; used exclusively for automated tasks; multiple users may direct it; no more than one free machine account alongside a free personal account.
- One login may be used by only one person; a paid organisation may give access only to as many personal accounts as its subscription allows.
- (AI section) Inputs and outputs may be used for model training unless the user opts out or a GitHub Customer Agreement / volume licence governs the use.

### Seats and AI credits for organisations
- Copilot Business $19/user/month with 1,900 AI credits per user; Copilot Enterprise $39 with 3,900 (GitHub Enterprise Cloud only); "Copilot access" at $0 incremental (GHEC) or $10 standalone with no included usage. 1 AI credit = $0.01.
- A seat is a licence for one user; assignment is required even at $0. Credits from licences form a **shared pool**; usage beyond it is billed; budgets at user, cost-centre and enterprise level. Code completions don't consume credits.
- Seats can be added or removed mid-cycle (prorated add; removal billed to cycle end).

### Individual plans
- Copilot Pro $10 (1,500 credits incl. flex), Pro+ $39 (7,000), Max $100 (20,000); Free and Student have small allowances. Credits reset monthly; extra usage can be bought. Agentic features (agent mode, cloud agent, third-party coding agents) consume credits. Rate limits also apply; the page tells users making "frequent or automated requests" to adjust their pattern.
- Being assigned a Business/Enterprise seat cancels a personal paid plan.

### Copilot CLI in GitHub Actions
- Programmatic mode `copilot -p … --no-ask-user` with `--allow-tool` rules; GitHub recommends **GitHub Agentic Workflows** for most automation.
- **PAT** (fine-grained, "Copilot Requests" permission, as `COPILOT_GITHUB_TOKEN`): the run authenticates as that user; credits come from that user's seat. Works in any repository but "introduces operational and security risks for organizations running automations at scale".
- **`GITHUB_TOKEN`**: authenticates as an installation, no individual user. In a personal repository, billed to the owner's seat; in an organisation repository, **metered to the organisation** when the owner enables "Allow use of Copilot CLI billed to the organization". This is the recommended approach; user-level budgets don't apply, so use cost centres.
- Security: least-privilege permissions; fork-triggered workflows are higher prompt-injection risk.

### Copilot SDK authentication
- Methods: signed-in user; **GitHub OAuth App / GitHub App** (apps acting for users, each user's subscription billed); environment variables (CI/automation, subscription required); **server-to-server** (organisation-attributed automation, no user subscription, organisation policy required); **BYOK** (own keys from Foundry, OpenAI, Anthropic and others; no Copilot subscription).
- OAuth setup is "Best for: Multi-user apps, internal tools with org access control, SaaS products"; each user authenticates with their own account and "Copilot usage is billed to each user's subscription"; per-user rate limits; the app manages token storage and refresh.
- Server-to-server: a GitHub App with the "Copilot Requests" organisation permission, installed on the organisation to be billed; one-hour installation tokens; no signed-in user. In Actions, `permissions: copilot-requests: write` with `GITHUB_TOKEN`.

### Copilot cloud agent (context)
- New "Copilot in the cloud" experience for paid plans from 28 Oct 2026; compute draws on the account's Actions allowance, separate from AI credits; each Actions-based session has a hard **59-minute** limit; repository automations (scheduled or event-driven) in eligible private and internal repositories.

## Key quotes
1. "Accounts registered by "bots" or other automated methods are not permitted. We do permit machine accounts" (Terms of Service, B.2)
2. "Multiple users may direct the actions of a machine account, but the owner of the Account is ultimately responsible for the machine's actions." (Terms of Service, B.2)
3. "Your login may only be used by one person — i.e., a single login may not be shared by multiple people." (Terms of Service, B.2)
4. "Using `GITHUB_TOKEN` in an organization-owned repository is the recommended approach for automations." (Copilot CLI in GitHub Actions)
5. "Copilot usage is billed to each user's subscription" (Copilot SDK, GitHub OAuth setup)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/identity: the factory's service identity is the GitHub App, shown as `<app>[bot]` | GitHub Apps can now also carry Copilot usage ("Copilot Requests" permission), billed to the installing organisation | ✅ consistent, extended |
| S-411: GitHub Copilot moving to usage-based billing | Confirmed: AI credits (1 credit = $0.01), pooled per organisation | ✅ confirmed |

## Relevance to our framework
Our verdicts:

| Pattern | Verdict |
|---|---|
| (a) A person uses their own Copilot CLI/IDE seat against our CLI/MCP door | **Allowed** |
| (a') Our tool runs Copilot on each user's own subscription via GitHub OAuth (Copilot SDK) | **Allowed** (documented for multi-user apps and SaaS); billed per user, per-user rate limits |
| (b) A company assigns Business/Enterprise seats to named people | **Allowed**; one seat per user; pooled credits and budgets |
| (c) 24/7 lanes via `GITHUB_TOKEN` in the client's organisation repositories or a GitHub App with "Copilot Requests" | **Allowed with conditions**: org owner enables the org-billing policy; cost centres for budgets |
| (c) Lanes on a dedicated machine account with its own Copilot seat | **Allowed** (machine accounts are explicitly permitted; a human owner is responsible) |
| One person's PAT driving the whole factory | **Allowed but discouraged** (billed to that seat; docs flag the risk at scale) |
| Several people sharing one login | **Not allowed** |

- **(a) Pattern:** **organisation-metered automation identity**: the work runs as an app installation, and the bill goes to the organisation, not to a person's seat. This is exactly the shape our factory needs and the one Anthropic offers only through API keys.
- **(b) Lightest adoption:** our existing GitHub App (docs/identity) requests the "Copilot Requests" permission; a Copilot runner adapter mints one-hour installation tokens per run (as it already does for forge access) and the client turns on org billing. No new identity and no stored long-lived secret.
- **(c) Values:** serves *safe by structure* (short-lived, scoped token, no human login), *the client owns it* (billed to the client's organisation, in the client's GitHub) and *borrow proven parts*; strains *seams, not vendors* slightly (a Copilot-specific permission on the App).
