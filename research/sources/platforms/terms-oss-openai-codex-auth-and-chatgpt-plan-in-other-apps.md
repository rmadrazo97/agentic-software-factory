# OpenAI: Codex "Authentication" docs, "Sign in with ChatGPT", "Using your ChatGPT plan in other apps and sites" (+ partner directory, and Kilo Code's "Using ChatGPT subscriptions")

> **Source record**
> - **ID:** S-473
> - **Author / org:** OpenAI (developer docs and Help Center); Kilo Code (docs)
> - **Type:** platform/repository (product documentation)
> - **Date:** living docs read 2026-11-30. The "Sign in with ChatGPT" help article was "updated last month", "Using your ChatGPT plan" was "updated 17 days ago"; the Codex auth page and partner page are undated
> - **URL:** https://learn.chatgpt.com/docs/auth (redirect target of https://developers.openai.com/codex/auth; read as `.md`) (+ https://learn.chatgpt.com/docs/sign-in-with-chatgpt, https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt, https://help.openai.com/en/articles/20001542, https://kilo.ai/docs/ai-providers/openai-chatgpt-plus-pro read from https://kilo.ai/docs/llms.txt)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Codex auth page, both help articles and the Kilo page; 🟡 the developer "Sign in with ChatGPT" page was read through its partner list and first section only
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI takes the opposite line to Anthropic (S-471). It runs a formal programme that lets ChatGPT Go, Plus, Pro and Business subscribers spend their **plan allowance in third-party apps**. Each app is approved separately by the user, has its own weekly cap, and stops (never switches to paid) at the limit. Its partner page lists OpenCode, OpenClaw, Pi and T3 as open-source integrations, and Kilo Code, Warp, Devin, Amp and others as commercial apps. For Codex itself, OpenAI separates two sign-ins. A ChatGPT login follows the workspace's RBAC, retention and residency. An API key bills at API rates and is the recommended path for CI/CD. ChatGPT Enterprise adds **Codex access tokens** for trusted automation that needs workspace entitlements without a browser.

## Detailed notes
**Codex "Authentication"**
- *Two methods:* Sign in with ChatGPT (subscription access) or an API key (usage-based). Desktop, CLI and IDE support both; Codex cloud requires ChatGPT sign-in.
- *Which policies apply:* ChatGPT sign-in follows workspace permissions, RBAC and Enterprise retention and residency. An API key follows the API organisation's retention and data-sharing settings.
- *API key:* billed through the OpenAI Platform at standard API rates, not plan credits. Some ChatGPT-workspace features are limited. Recommended for programmatic Codex CLI workflows such as CI/CD, with a warning not to expose Codex execution in untrusted or public environments.
- *Codex access tokens (Enterprise):*
  - Admins can let permitted members create tokens for "trusted, non-interactive Codex local workflows".
  - Intended for "trusted scripts, schedulers, and private CI runners"; general API calls should still use Platform keys.
  - Read by the CLI from `CODEX_ACCESS_TOKEN` via `codex login --with-access-token`.
- *Credential storage:*
  - `~/.codex/auth.json` (plaintext) or the OS keyring, set by `cli_auth_credentials_store` (`file | keyring | auto | ephemeral`). The docs say to treat `auth.json` like a password.
  - Admins can enforce `forced_login_method = "chatgpt" | "api"` and `forced_chatgpt_workspace_id`. Codex logs out and exits on a mismatch.
- *Headless:* device-code login (beta) is preferred. The fallback is copying `auth.json` from a machine with a browser.

**"Sign in with ChatGPT" (Help Center)**
- Identity sign-in for partner sites, which receive name, email and profile picture only.
- "Subscription sharing" is a separate permission that a participating tool may request.
- Organisations control both in Admin Console › External access. Identity sign-in and delegated access are separate permissions.
- Developers apply through an interest form; it launched with a limited partner set.

**"Using your ChatGPT plan in other apps and sites" (Help Center)**
- *Who:* Go, Plus, Pro and Business subscribers can let participating commercial apps use their plan. "Supported open-source tools remain available to all ChatGPT users."
- *What it uses:* eligible requests consume the plan's included "ChatGPT Work and Codex allowance" or applicable credits. No OpenAI API key is created or shared, and conversations and memory are not shared.
- *Per-app limits:* Settings › Usage shows each app's usage and sets a **weekly limit per app**, as a percentage of overall weekly usage. The limit is a cap, not a reserved pool.
- *At the limit:* the app stops using plan usage. Credits are used only if the user turned on "let apps use credits" (off by default; the app limit must be 100%).
- *Business admins:* allow "Use ChatGPT plan" per app in Admin Console and set a workspace-wide percentage for "usage in other services".
- No automatic switch to the app's own paid billing.

**Partner directory (learn.chatgpt.com/docs/sign-in-with-chatgpt)**
- Apps with plan usage: Amp Code, Conductor, Dactyl, Devin, Hermes Agent, Hyperagent, Kilo Code, Lovable (coming soon), Notion, Vercel, Vorflux, Warp.
- Sign-in only: Airtable, Canva, GitLab, HubSpot, Supabase.
- Open-source integrations: OpenClaw, **OpenCode**, Pi, T3.

**Kilo Code, "Using ChatGPT subscriptions"**
- Sign-in and subscription connection are separate. The subscription is connected on Kilo's BYOK page and served through the Kilo Gateway; eligible models show a "BYOK" badge.
- *Personal connection:* the member's own usage.
- *Organisation:* each member connects their own ChatGPT account.
- *Organisation shared services:* owners can connect one ChatGPT account for "eligible automation requests, such as Code Reviews or the Slack bot", which consumes that account's allowance.
- The route supports the Responses API only. At the ChatGPT limit the request errors and is not retried on a saved API key or Kilo credits.
- One caveat: some token-renewal failures can fall back to a saved key or credits.

## Key quotes
- "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs." (Codex Authentication, Sign in with an API key)
- "Access tokens are intended for trusted scripts, schedulers, and private CI runners." (Codex Authentication, access tokens)
- "An app limit is a cap - not a separate pool of usage." (Using your ChatGPT plan in other apps)
- "If an app can't use your plan or credits, it won't automatically switch to another paid option." (Using your ChatGPT plan in other apps)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Lane runs use metered commercial terms (cost, compliance) | OpenAI itself recommends API keys for CI/CD. Plan sharing is opt-in per user per app, and Enterprise access tokens exist for trusted automation | ✅ consistent: metered keys for lanes; a subscription path exists but is the person's allowance, not the factory's |
| There is no fallback to other terms (security 6) | OpenAI's plan sharing also never auto-switches to paid billing at the limit | ✅ same design choice by the provider |

## Relevance to our framework
- **Pattern:** provider-sanctioned **"bring your own plan"**. The person approves each app, sets a per-app weekly cap, and the provider stops at the limit rather than switching to paid billing. For automation, the provider points to API keys or, on Enterprise, scoped access tokens.
- **Lightest adoption:**
  - Lane runs stay on a dedicated API key; nothing changes.
  - Optionally, a deployment may register an OpenAI **Codex access token** (Enterprise) as the credential for a `codex-exec` runner. It is a credential-registry entry like any other, with `plan: chatgpt-enterprise` in the model map and the caps counting at list price, as the cost design already says for flat-rate plans.
- **Values:**
  - *Doors, not a harness* is served: a person's own Codex or OpenCode can keep their plan when using the factory's MCP door.
  - *Safe by structure* is served if `auth.json`-style tokens never enter the sandbox and only the proxy holds them.
  - *Thin by default:* add the access-token path only when a client on ChatGPT Enterprise asks.
