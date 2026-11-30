# Coding agents on OpenRouter: OpenRouter's "OpenAI Compatibility", "Claude Code", "Bring your own subscription", "OpenCode" and "Deploy Coding Agents" guides + Claude Code docs "Other LLM gateways" and "Connect Claude Code to an LLM gateway"

> **Source record**
> - **ID:** S-489
> - **Author / org:** OpenRouter (integration guides); Anthropic (Claude Code docs)
> - **Type:** platform/repository (official documentation) (folder: `platforms/`)
> - **Date:** living docs, undated; read 2026-11-30 (OpenRouter's "Deploy Coding Agents" guide is marked Beta; the Claude Code gateway page cites Claude Code v2.1.285 for `allowedProviders`)
> - **URL:** https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration (+ https://openrouter.ai/docs/guides/features/compatibility, https://openrouter.ai/docs/cookbook/coding-agents/bring-your-own-subscription, https://openrouter.ai/docs/cookbook/coding-agents/opencode-integration, https://openrouter.ai/docs/cookbook/coding-agents/deploy-coding-agents, https://code.claude.com/docs/en/llm-gateway, https://code.claude.com/docs/en/llm-gateway-connect)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full prose read (code samples skipped; the Claude Code connect page read for the credential, verification and subscription sections, troubleshooting table skimmed)
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenRouter is wire-compatible with OpenAI's SDKs (base URL `https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY`, author-prefixed model IDs) and also exposes an Anthropic Messages "skin" at `https://openrouter.ai/api`, so Claude Code connects with `ANTHROPIC_BASE_URL` plus the OpenRouter key as `ANTHROPIC_AUTH_TOKEN`. Because Claude Code cannot send OpenRouter's `provider` object, OpenRouter says it is "only guaranteed to work with the Anthropic first-party provider" and tells admins to pin the provider with a preset or an account-wide provider allowlist. Open-source agents (OpenCode and others) list OpenRouter as a built-in provider keyed by one API key. OpenRouter also now offers **"Bring your own subscription"**: Claude Code or Codex sends the user's claude.ai or ChatGPT login through OpenRouter, which forwards it for that request. Anthropic's own gateway docs say it does not endorse or audit third-party gateways, and that gateway traffic is billed to "whoever owns the credential the gateway forwards".

## Detailed notes

### OpenAI compatibility (OpenRouter)
- Three changes: base URL `https://openrouter.ai/api/v1`, an OpenRouter key, and a prefixed model slug (`anthropic/...`, `openai/...`).
- Supported: Chat Completions, Responses, embeddings, images, audio, models list, files, batch. Not supported: Assistants/Threads, Realtime, fine-tuning.
- **"OPENAI_API_KEY fallback trap":** if the key argument is empty the OpenAI SDK reads `OPENAI_API_KEY` and sends that OpenAI key to openrouter.ai (401). Validate `OPENROUTER_API_KEY` explicitly.
- Optional attribution headers (`HTTP-Referer`, `X-OpenRouter-Title`) feed OpenRouter's public app rankings.

### Claude Code with OpenRouter (OpenRouter guide)
- Set `ANTHROPIC_BASE_URL=https://openrouter.ai/api` (not `/api/v1`), the OpenRouter key as `ANTHROPIC_AUTH_TOKEN` (sent as `Authorization: Bearer`), and `ANTHROPIC_API_KEY` explicitly empty; run `/logout` once to clear a cached claude.ai login; verify with `/status`.
- The "Anthropic Skin" passes thinking blocks and native tool use through; billing is OpenRouter credits.
- **Provider pinning:** Claude Code sends plain Messages payloads without a `provider` object, so either reference a preset (`ANTHROPIC_DEFAULT_SONNET_MODEL="@preset/claude-code"` with `provider.order: ["anthropic"]`, fallbacks kept) or restrict the account/workspace to Anthropic only in privacy settings.
- The guide pitches provider failover "between multiple Anthropic providers", org budgets and usage analytics as the reasons to use it.
- Model roles are set by `ANTHROPIC_DEFAULT_{FABLE,OPUS,SONNET,HAIKU}_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL`; `~latest` aliases work but trigger an unrecognised-model warning; pinning a versioned ID (e.g. `anthropic/claude-opus-5.5[1m]`) is recommended.
- Secret hygiene: a plaintext key in a shell profile is easy to leak; `apiKeyHelper` keeps it off disk.

### Bring your own subscription (OpenRouter guide)
- Claude Code: sign in with claude.ai (`/login`), unset `ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY`, set `ANTHROPIC_BASE_URL` to OpenRouter and pass the OpenRouter key in `ANTHROPIC_CUSTOM_HEADERS` as `x-api-key`. Codex: ChatGPT login plus an OpenRouter provider block sending the key in an `x-api-key` header.
- Anthropic models in Claude Code and OpenAI models in Codex then run on the user's plan "with no OpenRouter credits or fees"; other models use credits; at the plan limit the CLI shows the limit error.
- Requests needing HIPAA, ZDR or a data region cannot use the subscription and are billed to credits; subscription requests always go to the provider's standard endpoint under the plan's terms. Not available for Claude Desktop or provider-hosted cloud sessions.

### OpenCode and fleet deployment (OpenRouter guides)
- OpenCode has OpenRouter as a built-in provider: `/connect`, paste the key, pick a model; terminal and desktop share `opencode.json` and stored credentials.
- "Deploy Coding Agents" (Beta): roll out OpenRouter's Ori launcher by MDM with a policy that allows only OIDC sign-in, only keys from the organisation/workspace (`ORI_REQUIRED_ORGANIZATION_ID`, `ORI_REQUIRED_WORKSPACE_ID`), only approved agents (`ORI_ENABLED_HARNESSES`), optional region pin, and a maximum per-key credit limit (`ORI_KEY_LIMIT`); agent tokens expire after about 24 hours.

### Claude Code docs: "Other LLM gateways" and "Connect Claude Code to an LLM gateway" (Anthropic)
- A gateway is described as a proxy "your organization runs"; any gateway exposing a supported API format works, but Anthropic "doesn't endorse, maintain, or audit third-party gateway products" and does not support routing Claude Code to non-Claude models through any gateway.
- Benefits listed: provider key stays server-side, usage attribution, budgets, audit logs, provider switching. Roll-out: give the gateway the provider credential, issue each developer a gateway credential, distribute via managed settings; `allowedProviders: ["customEndpoint"]` plus a pinned `ANTHROPIC_BASE_URL` makes the gateway the only allowed destination (v2.1.285+).
- **Subscriptions and gateways:** with a gateway credential active, requests carry that credential instead of the claude.ai login and are billed per token to the credential's owner (the organisation's Console account, or Bedrock, Agent Platform or Foundry account). Setting only `ANTHROPIC_BASE_URL` without a gateway credential keeps the claude.ai login as the active credential, and gateways passing that to Anthropic must forward `Authorization` and the OAuth `anthropic-beta` capability.
- Credential variable choice: `ANTHROPIC_AUTH_TOKEN` for bearer gateways, `ANTHROPIC_API_KEY` for `x-api-key` gateways. Remote Control and voice dictation are disabled when `ANTHROPIC_BASE_URL` points at a non-Anthropic host. Claude Code still sends some background traffic (version checks, telemetry) directly to Anthropic and others, outside the gateway.

## Key quotes
1. OpenRouter Claude Code guide: "Claude Code with OpenRouter is only guaranteed to work with the Anthropic first-party provider."
2. OpenRouter BYOS guide: "OpenRouter uses your subscription login for that request only and never stores or logs it."
3. OpenRouter BYOS guide: "Subscription requests always go to your provider's standard endpoint under your plan's terms"
4. Claude Code docs, Other LLM gateways: "Anthropic doesn't endorse, maintain, or audit third-party gateway products"
5. Claude Code docs, Subscriptions and gateways: "That traffic is billed per token to whoever owns the credential the gateway forwards"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "A third party offering Claude login, routing through Free/Pro/Max/Ultra credentials" is prohibited by Anthropic (model-access, from S-478; Usage Policy in S-464) | OpenRouter, a third party, now documents routing a claude.ai login through its service for Claude Code | ⚠️ OpenRouter offers what our Anthropic sources prohibit for third parties; our refusal stands and needs a named check |
| The proxy builds the credential itself; no adapter sends a subscription bearer ([model-access](../../../docs/model-access/README.md) "Structural refusal") | In BYOS mode the subscription rides in `Authorization` and the OpenRouter key in `x-api-key`; in API mode the OpenRouter key is the bearer | ✅ holds if the proxy **replaces** both `Authorization` and `x-api-key` on every OpenRouter call, never forwards them |
| Doors: people keep their own tools (values 2) | Claude Code, Codex, OpenCode and OpenAI-SDK agents all point at OpenRouter by base URL and key | ✅ one adapter covers OpenAI- and Anthropic-format harnesses |
| No silent fallback in harness config (cost) | Claude Code cannot carry `provider` routing; OpenRouter's own advice is a preset or account allowlist | ✅ consistent with pinning in account policy (S-487) |

## Relevance to our framework
Q14, model-access (structural refusal, doors), identity (proxy credential injection), agents (runner config). Shows how harnesses reach OpenRouter and where the terms risk sits.
- **(a) Pattern:** a hosted gateway is reached by two settings (base URL, credential), so harnesses need no code; but the gateway, not the harness, must carry routing policy, and the credential the gateway forwards decides whose contract and bill apply.
- **(b) Lightest adoption:** the run proxy treats `openrouter.ai` like any model host in identity 3: it strips any inbound `Authorization` and `x-api-key` and injects the factory's OpenRouter key (or WIF token), so a subscription login can never reach OpenRouter from a lane. Runner configs set the base URL to the proxy and a dummy credential, as today. Kit line: "OpenRouter's Bring-your-own-subscription mode is unsupported; a person's own seat stays in their own tool (model-access, People's seats)". Provider pin lives in the client's OpenRouter workspace guardrail (S-487).
- **(c) Values:** serves *doors, not a harness* (every harness has a base-URL door) and *seams, not vendors*. Strains *safe by structure* if any lane were allowed to pass a person's login through a third party; the header-replacement rule keeps it structural rather than a prompt or policy.
