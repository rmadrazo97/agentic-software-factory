# OpenAI Codex docs: "Authentication", "Maintain Codex account auth in CI/CD (advanced)", "Access tokens", "Service accounts", "Codex pricing" (+ OpenAI Terms of Use, account clauses)

> **Source record**
> - **ID:** S-481
> - **Author / org:** OpenAI
> - **Type:** platform/repository (official product docs + terms of service)
> - **Date:** docs undated (living; read 2026-11-30); Terms of Use effective 2026-01-01
> - **URL:** https://learn.chatgpt.com/docs/auth ; https://learn.chatgpt.com/docs/auth/ci-cd-auth ; https://learn.chatgpt.com/docs/enterprise/access-tokens ; https://learn.chatgpt.com/docs/enterprise/service-accounts ; https://learn.chatgpt.com/docs/enterprise/usage-limits ; https://learn.chatgpt.com/docs/pricing (all read as `.md`; developers.openai.com/codex/* redirects here) ; https://openai.com/policies/row-terms-of-use/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Authentication, CI/CD auth (first half) and Service accounts read in full or nearly; Access tokens read to the expiration section; Pricing read for plans and included usage; Terms of Use read in "Registration and access" and "Using our Services". The Business Terms and help-centre articles on Business/Enterprise credits were not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI documents a subscription path for automation that Anthropic does not: Codex supports **ChatGPT sign-in** (subscription) and **API keys** (usage-based), and says API keys are "the right way to authenticate automation", yet it also documents running Codex in CI on a person's ChatGPT login (copy and keep refreshing `~/.codex/auth.json` on a trusted private runner, one machine or serial job stream per copy). For organisations, ChatGPT Business and Enterprise workspaces can issue **Codex access tokens** for "trusted scripts, schedulers, and private CI runners", tied to the member who creates them, and Enterprise pay-as-you-go workspaces can create **service accounts**: non-human workspace identities with their own roles, groups, plugins and tokens. The individual Terms of Use still forbid sharing account credentials. Plus and Business have five-hour message windows (estimates per model), Pro has none currently, weekly limits may apply, and Enterprise with flexible pricing has no fixed rate limits.

## Detailed notes

### Sign-in methods (Authentication)
- Two ways for a person to sign in: ChatGPT (subscription access) or API key (usage-based, billed at API rates). Desktop app, CLI and IDE support both; **Codex cloud requires ChatGPT sign-in**.
- Sign-in decides governance: ChatGPT sign-in follows workspace permissions, RBAC and Enterprise retention/residency; an API key follows the API organisation's settings.
- API keys: "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs"; don't expose Codex execution in untrusted or public environments. With an API key, cloud features (GitHub code review, Slack) are unavailable.
- Headless devices: device-code login (beta), copying `auth.json`, or SSH-forwarding the localhost callback. `auth.json` holds access tokens and must be treated like a password.
- Admin enforcement: `forced_login_method = "chatgpt" | "api"` and `forced_chatgpt_workspace_id`; mismatched credentials are logged out. `cli_auth_credentials_store` (file, keyring, auto, ephemeral) can be enforced.

### CI/CD on a ChatGPT login (advanced guide)
- States that an API key is the right way to authenticate automation; the guide is only for when you "specifically need to run the workflow as your Codex account".
- Pattern: seed `auth.json` once with `codex login`, place it on the runner, run Codex, let it refresh (sessions refresh after about 8 days, or on a 401), persist the refreshed file. Example: weekly scheduled GitHub Actions job on a self-hosted runner with persistent `CODEX_HOME`.
- Conditions: trusted private infrastructure; not for public or open-source repositories; only one machine or serialised job stream per `auth.json` copy; no calling the OAuth token endpoint yourself.

### Codex access tokens (Business and Enterprise)
- ChatGPT workspace credentials scoped to Codex, for non-interactive local workflows (`codex exec`, app-server automation, scripts, scheduled jobs, CI runners). Each token **represents the member who created it**; runs use that user's access and appear in workspace governance data.
- An owner enables token creation in Permissions & roles and can cap token lifetime; scoped tokens must expire (e.g. 7–90 days). Disabling a member's local Codex permission suspends their tokens.
- Listed risks: leaked secrets, untrusted runners (public CI, forked PRs), **shared identities** ("one person's token reused across unrelated teams makes ownership and audit trails less clear"), stale credentials, wrong scope. If a Platform API key works, keep using it.

### Service accounts (pay-as-you-go workspaces)
- Non-human ChatGPT workspace identities for CI runners, scheduled jobs and shared integrations, "without relying on an employee's account", with their own groups, roles, plugins and auditability. Only owners and admins create them; sharing roles User / Configure / Manager. **Available only on pay-as-you-go plans.**
- Tokens represent the service account (Codex CLI 0.142.0+, `CODEX_ACCESS_TOKEN`); provisioning via SCIM (`userType: ServiceAccount`) or the Admin API; API Platform service accounts and keys are a separate billing world.

### Plans and included usage (Pricing)
- Plus $20/month; Pro from $100 ($100, $200 or $500); Business $20/user/month annual or $25 monthly (2+ users); Enterprise & Edu via sales (SCIM, RBAC, Compliance API, retention and residency). An "API Key" option is described as "Great for automation in shared environments like CI".
- Included usage is shown as local messages per **five-hour** window for Plus and Standard Business (ranges per model, e.g. GPT-6.2 Sol 17–180); "Pro plans currently have no five-hour limit"; "Weekly limits may also apply". Enterprise/Edu with flexible pricing: no fixed rate limits, usage scales with credits; without flexible pricing: per-seat limits like Plus. Credits extend usage on eligible plans.
- Workspace usage controls cover only eligible plan usage, not Platform API billing.

### Terms of Use (individuals, effective 1 Jan 2026)
- Business Terms govern ChatGPT Enterprise, the APIs and business services.
- "Registration": no sharing account credentials or making the account available to anyone else.
- Prohibited: automatically or programmatically extracting data or Output; circumventing rate limits or restrictions; reselling or distributing the Services.

## Key quotes
1. "The right way to authenticate automation is with an API key." (CI/CD auth guide, intro)
2. "only one machine or serialized job stream will use a given `auth.json` copy" (CI/CD auth guide, When to use this)
3. "Access tokens are intended for trusted scripts, schedulers, and private CI runners." (Authentication)
4. "Service accounts let you run and scale headless Codex workflows across your organization without relying on an employee's account." (Service accounts)
5. "You may not share your account credentials or make your account available to anyone else" (Terms of Use, Registration)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003 §4 lists `codex exec` as a candidate headless runner | Supported with API keys, Codex access tokens, or service-account tokens | ✅ confirmed |
| S-121 (Codex enterprise roles and usage limits) | This record adds access tokens and service accounts, which S-121 did not cover | — new detail |

## Relevance to our framework
Our verdicts:

| Pattern | Verdict |
|---|---|
| (a) A person's own Codex CLI on their ChatGPT plan calling our CLI/MCP door | **Allowed** |
| A person running `codex exec` in their own private CI on their own ChatGPT login (`auth.json`) | **Allowed with conditions**: trusted private runner, not open-source repos, one machine/serial stream per copy; API key still recommended |
| (b) A company buys Business/Enterprise seats per person; members create personal Codex access tokens for their own scheduled jobs | **Allowed with conditions**: owner enables tokens, finite expiry, token acts as that member; reusing one person's token across teams is flagged as a risk |
| (c) Unattended 24/7 factory lanes on a **Codex service account** in the client's Enterprise pay-as-you-go workspace | **Allowed** (the documented org-scale non-human identity) |
| (c) Lanes on an API key in the client's Platform organisation | **Allowed** (recommended default) |
| Sharing one Plus/Pro login among people, or one `auth.json` across parallel runners | **Not allowed** (Terms of Use; guide conditions) |
| Rotating several people's logins to dodge limits | **Not allowed** ("circumvent any rate limits") |

- **(a) Pattern:** a provider-issued *service account with workspace RBAC and expiring scoped tokens* is the cleanest match for a factory lane identity; it mirrors our GitHub App service identity (docs/identity).
- **(b) Lightest adoption:** in the `codex exec` runner adapter, accept `OPENAI_API_KEY` or `CODEX_ACCESS_TOKEN` from the client's secret store; recommend a service-account token on Enterprise PAYG, an API key elsewhere. No code beyond passing an environment variable.
- **(c) Values:** serves *seams, not vendors* (one credential slot, two vendor-specific values) and *safe by structure* (expiring scoped tokens, no human login in the sandbox). The `auth.json`-in-CI pattern strains *safe by structure* (a refresh token on a runner) and is for people, not lanes.
