# GitHub Agentic Workflows (`gh aw`): "Authentication", "Billing", "AI Engines" and the Claude and Codex engine references (per-engine credentials, `copilot-requests: write`, Workload Identity Federation, no subscription OAuth)

> **Source record**
> - **ID:** S-475
> - **Author / org:** GitHub (`github/gh-aw` repository documentation)
> - **Type:** platform/repository
> - **Date:** living docs as of the commit of 2026-11-29; the Anthropic WIF section is marked "available since v0.79.6 (2026-06-11)"
> - **URL:** https://github.com/github/gh-aw (files read: `docs/src/content/docs/reference/auth.mdx`, `reference/billing.md`, `reference/engines.md`, `reference/engines/claude.md`, `reference/engines/codex.md`, `engines/claude.md`, `engines/codex.md`; published at https://github.github.com/gh-aw/reference/auth/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the engine-credential, Copilot, Anthropic and OpenAI sections of `auth.mdx`, the Copilot part of `billing.md`, and the opening and comparison sections of `engines.md`; 🟡 the Claude and Codex engine references were read for their auth and Copilot-inference sections only; troubleshooting, the GitHub App sections and the other engines (Gemini, Pi, Agy) were scanned by heading
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes plus short quotes (license: MIT, which would permit more)

## Summary
gh-aw is GitHub's open-source "agent factory" for Actions. Its model-access rules are the strictest of the open-source projects read. Every engine (Copilot, Claude Code, Codex, Gemini, Pi, Agy) runs on **metered or organisation-billed credentials only**: an org Copilot plan via `copilot-requests: write`, a fine-grained PAT, a provider API key, or short-lived **Workload Identity Federation** (GitHub OIDC exchanged for a provider token, held by the firewall's API-proxy sidecar). It explicitly rejects subscription logins: `CLAUDE_CODE_OAUTH_TOKEN` is ignored, ChatGPT login is unsupported, and OAuth user tokens (`gho_`) fail at activation. Third-party harnesses (Claude Code, Codex) can also be billed through the org's **Copilot** plan by prefixing the model with `copilot/`. Inference is capped per run in AI credits (`max-ai-credits`, default 1000) by the proxy.

## Detailed notes
**Engines and credentials (`auth.mdx`, `engines.md`)**
- *Built-in engines:* Copilot (default), Claude Code, OpenAI Codex, Gemini CLI (deprecated), Pi, Agy (experimental). Custom engines can be imported.
- *Before setup:* review provider terms, retention, accessible content, outbound destinations and artifact access, because the engine, provider and tools decide where repository context goes.
- *Copilot, recommended path: `permissions: copilot-requests: write`.*
  - Uses the run's `GITHUB_TOKEN`, so there is no PAT or secret. Tokens are minted per run and revoked, and billing flows to the organisation's Copilot plan "not an individual user's quota".
  - Requires an org-owned repo, centralized Copilot billing enabled (Org › Copilot › Policies › Copilot CLI › "Allow use of Copilot CLI billed to the organization"), and the recompiled lock file.
  - Not available in personal repositories.
- *Copilot, fallback: `COPILOT_GITHUB_TOKEN`.*
  - A fine-grained PAT with the Copilot Requests permission. Inference is attributed to and limited by the PAT owner's Copilot entitlements.
  - OAuth user tokens (`gho_`) are rejected at activation: they are "broad user-session credentials and cannot be scoped appropriately for automation".
- *Claude:* `ANTHROPIC_API_KEY`, or Anthropic WIF.
  - Under WIF the workflow needs `id-token: write`, and a federation rule is configured in the Anthropic Console. The proxy sidecar exchanges the GitHub OIDC token at `https://api.anthropic.com/v1/oauth/token`, so there is no long-lived secret on the repo.
  - `CLAUDE_CODE_OAUTH_TOKEN` "is not supported"; provider OAuth billing through Claude Team or Max is not supported and the secret is ignored.
  - `ANTHROPIC_BASE_URL` in `engine.env` routes to an Anthropic-compatible proxy.
- *Codex:* `CODEX_API_KEY` or `OPENAI_API_KEY`, OpenAI WIF, or Azure Entra OIDC. "ChatGPT subscription login is not supported." `OPENAI_BASE_URL` routes to Azure or an internal LLM router.
- *Gemini:* `GEMINI_API_KEY` or Google WIF.
- *Pi:* picks credentials from the model's provider prefix (`copilot/`, `anthropic/`, `openai/`).

**Copilot inference behind other harnesses (`engines/claude.md`, `engines/codex.md`)**
- `model: copilot/auto` (or `engine.model-provider: github`) runs **Claude Code or Codex on GitHub Copilot inference** with no Anthropic or OpenAI key. It is billed through the org plan with `copilot-requests: write`.
- For Claude, `copilot/auto` picks the newest advertised Sonnet, then Opus, then Haiku, and "never selects a GPT model or switches providers".
- Copilot inference requires the AWF sandbox. Some features (native web search for Claude) are unavailable on this provider.

**Billing (`billing.md`)**
- Two independent costs: Actions minutes (a typical run is a 10 to 30 second pre-activation job plus a 1 to 15 minute agent job, with about 1.5 minutes of runner setup per job) and AI inference.
- Copilot org billing charges **AI Credits (AIC)** to the organisation's Copilot tenant. Individual/seat billing goes through the PAT owner.
- `copilot-requests: none` opts out explicitly.
- The API proxy enforces `max-ai-credits`. At exhaustion Copilot CLI can show an HTTP 403 "Authentication failed", which gh-aw classifies as budget, not billing.
- `max-turns` defaults to 500 and `max-ai-credits` to 1000. Enterprise defaults can be set as Actions variables (`GH_AW_DEFAULT_MAX_AI_CREDITS`).

## Key quotes
- "`CLAUDE_CODE_OAUTH_TOKEN` is not supported by GitHub Agentic Workflows." (auth.mdx, ANTHROPIC_API_KEY)
- "OAuth user tokens are intentionally rejected because they are broad user-session credentials and cannot be scoped appropriately for automation." (auth.mdx, COPILOT_GITHUB_TOKEN)
- "Billing flows through the organization's Copilot plan, not an individual user's quota." (auth.mdx, copilot-requests: write)
- "ChatGPT subscription login is unsupported." (reference/engines/codex.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| The sandbox holds no credentials; a proxy injects them (identity) | gh-aw's AWF API-proxy sidecar holds the WIF-exchanged provider token, and the compiler keeps secrets out of agent-visible env | ✅ same pattern |
| Every run is capped in budget (cost; values 6) | `max-ai-credits` per run (default 1000) enforced at the proxy, with budget exhaustion classified separately from billing errors | ✅ same pattern |
| Lane runs use metered commercial terms (cost) | Subscription OAuth (Claude, ChatGPT) is refused; only API keys, org Copilot billing, PATs or WIF | ✅ confirmed by an independent factory |

## Relevance to our framework
- **Pattern:** "org-billed or metered credentials only, never a person's subscription".
  - The preferred path has no long-lived secret at all: a per-run GitHub token for org-billed Copilot, or **OIDC federation to the model provider** (Anthropic, OpenAI and Google WIF).
  - A per-run credit cap is enforced at the proxy.
- **Lightest adoption:**
  1. In the identity design, allow the model-provider credential to be a **federated, short-lived token** that the proxy exchanges (GitHub OIDC or SPIFFE to Anthropic WIF). Identity already names SPIRE for this [S-310]; gh-aw shows the GitHub-OIDC variant with no new infrastructure for clients on GitHub.
  2. Add "subscription OAuth tokens are refused at registration" as a fixed check on credential class (a key-prefix check like gh-aw's `gho_` rejection).
  3. Note that a `copilot/` route lets a client already paying for Copilot Business run Claude-family models under its GitHub contract. That is a model-map `provider: github-copilot` entry, not new code.
- **Values:**
  - *Safe by structure* is served: no static key, and structural rejection of user tokens.
  - *Borrow proven parts* is served: GitHub OIDC and the provider's WIF.
  - *The client owns it* is served: billing on the client's org.
  - *Seams, not vendors* holds: the provider prefix sits in the model map, not in agents.
