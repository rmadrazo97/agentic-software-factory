# Model access in OpenHands, goose and Cline: LiteLLM/BYOK provider profiles, vendor LLM proxies, ChatGPT subscription login, and running Claude Code / Codex / Gemini CLI through ACP or the CLI to reuse a subscription

> **Source record**
> - **ID:** S-476
> - **Author / org:** OpenHands (All Hands AI) docs; goose (AAIF) docs; Cline docs
> - **Type:** platform/repository (product documentation)
> - **Date:** living docs read 2026-11-30 (none of the pages carries a date)
> - **URL:** OpenHands: https://docs.openhands.dev/openhands/usage/agent-canvas/model-configuration, https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents, https://docs.openhands.dev/openhands/usage/llms/openhands-llms, https://docs.openhands.dev/sdk/guides/llm-subscriptions, https://docs.openhands.dev/sdk/guides/agent-acp ; goose: https://goose-docs.ai/docs/getting-started/providers, https://goose-docs.ai/docs/guides/acp-providers ; Cline: https://docs.cline.bot/provider-config/anthropic, https://docs.cline.bot/provider-config/openai, https://docs.cline.bot/getting-started/cline-provider, https://docs.cline.bot/enterprise-solutions/configuration/remote-configuration/overview (all read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the OpenHands model-configuration, ACP-agents, OpenHands-provider and LLM-subscriptions pages, the goose ACP-providers page, and the four Cline pages; 🟡 the OpenHands `agent-acp` SDK guide was read to its configuration section, and the goose providers page (96 KB) was read for its provider tables, CLI and ACP provider sections and command-based authentication only
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted documentation)

## Summary
The three projects share one baseline: **bring your own key** to any provider through a broad adapter layer (LiteLLM in OpenHands, 85+ native providers in goose, 30+ in Cline), plus gateways (LiteLLM proxy, OpenRouter, Tetrate) and local models. Each also sells its own metered LLM route: the OpenHands provider "with no markup", Cline credits, goose's Tetrate onboarding. On subscriptions they split in two:
- **Direct OAuth into the provider's API**, used only where the provider sanctions it: ChatGPT Plus/Pro (OpenHands SDK, goose, Cline) and Copilot device flow (goose).
- **Delegation to the vendor's own CLI**, through ACP or by shelling out, so the user's Claude Code, Codex or Gemini CLI login is reused: OpenHands ACP agents, goose ACP providers, Cline's "Claude Code" provider.

The second path is the one projects use to keep offering Claude Pro/Max. It is clearly fine on a user's own machine. It becomes contested when a hosted or containerised backend is handed a `CLAUDE_CODE_OAUTH_TOKEN` (S-471).

## Detailed notes
**OpenHands**
- *Configuration paths (Agent Canvas):*
  - A provider API key (direct profile); an OpenHands LLM key (OpenHands provider); a local OpenAI-compatible server; a LiteLLM proxy (`litellm_proxy/<model>`); OpenRouter; DigitalOcean (billed to that account).
  - Or "a signed-in Claude Code, Codex, or Gemini CLI subscription", which is set up as an ACP agent, not an LLM profile.
  - *Provider Connections* store one provider key and base URL for many profiles, so rotating it is a single update. They are local backends only and hidden on OpenHands Cloud.
  - *Model Router* profiles route each task to a saved LLM profile (templates "OpenHands Router Pro" and "Flash").
- *OpenHands LLM provider:*
  - A key from OpenHands Cloud; the SDK routes `openhands/<model>` to `llm-proxy.app.all-hands.dev`.
  - The price table states provider rates "with no markup", sourced from LiteLLM's price database.
  - A few models are free only when served from app.all-hands.dev.
- *SDK subscription login:* `LLM.subscription_login(vendor="openai", model=...)` runs OAuth PKCE for **ChatGPT Plus/Pro**, caches credentials in `~/.openhands/auth/`, auto-refreshes, and exposes `llm.is_subscription`. OpenAI is "the first provider we support".
- *ACP agents (Agent Canvas and SDK `ACPAgent`):* the Agent Server spawns the vendor CLI over the Agent Client Protocol.
  - Commands: `claude-agent-acp` for Claude Code, `codex-acp`, `gemini --acp`, `pi-acp`, `opencode acp`.
  - The CLI "manages its own LLM, tools, and execution"; token usage and costs are captured into metrics.
  - *Login reuse:* a subscription login on the same machine takes priority over an API key. Claude Code reads the macOS Keychain or `~/.claude/.credentials.json`, Codex reads `~/.codex/auth.json`, Gemini reads `~/.gemini/oauth_creds.json`.
  - *Containers and cloud:* there is no host login, so onboarding asks for `CLAUDE_CODE_OAUTH_TOKEN` ("a Pro/Max OAuth token"), `CODEX_AUTH_JSON` (the contents of `auth.json`), or Google ADC JSON. These are stored as global secrets and exported into the subprocess environment.
  - OpenHands Cloud offers Claude Code, Codex and Gemini CLI as ACP agents. In SDK use, permission requests from the ACP server are auto-approved.

**goose**
- *Provider table:* 85+ providers (Anthropic, OpenAI, Bedrock, Vertex, Databricks, OpenRouter, Tetrate Agent Router, LiteLLM, local).
  - "ChatGPT Codex" requires a ChatGPT Plus/Pro subscription, with browser OAuth.
  - "GitHub Copilot" uses device-flow authentication.
  - Onboarding recommends Tetrate's Agent Router ($10 free credits) or OpenRouter, both through a browser auth flow.
- *Command-based authentication:* a custom provider can get its credential from a command (an IdP or key-vault script) re-run on a refresh interval. goose surfaces an error rather than reusing a stale credential.
- *CLI providers (deprecated):* Cursor Agent ("uses ... your Cursor subscription") is still listed. The ACP page says the `claude-code` CLI provider is deprecated.
- *ACP providers (recommended replacement):*
  - Amp, Claude (`claude-agent-acp`, "active Claude Code subscription"), Codex (`codex-acp`, ChatGPT Plus/Pro or API credits), Pi.
  - They pass goose extensions to the agent as MCP servers.
  - A tip says they let you use existing Claude Code or ChatGPT subscriptions with "no per-token API costs".
  - Limitations: no session resume or fork; ACP and goose session IDs differ, so telemetry may not correlate.

**Cline**
- *Anthropic:* either an API key, or the **Claude Code (subscription-based)** provider.
  - That provider points Cline at the installed, authenticated `claude` CLI path and "uses your Claude subscription limits instead of API token billing".
  - Tokens may not stream; images and prompt caching are limited.
- *OpenAI:* an API key, or an **OpenAI Codex (OAuth)** provider with browser sign-in, "using OAI subscriptions". Available models depend on the plan.
- *Cline provider (usage billing):* sign in, buy Cline credits, use 100+ models from one balance. **ClinePass** is a separate flat monthly subscription for open coding models.
- *Enterprise remote configuration:*
  - Admins set allowed providers and settings centrally in the hosted console (Cline, Bedrock, Vertex, Azure Foundry, Anthropic, OpenAI-compatible, LiteLLM).
  - Members then add their own credentials. With Cline or a LiteLLM master key, members need none.
  - The settings are enforced only in the VS Code and JetBrains extensions. The CLI and Desktop app let members choose other providers.
  - Cline writes a copy of the org settings into `.cline/remote-config/` or `.cline/enterprise/` in the working folder. That copy can include prompt-storage access keys, and the docs say to gitignore it.

## Key quotes
- "A signed-in Claude Code, Codex, or Gemini CLI subscription" (OpenHands model configuration, configuration-path table)
- "The login takes priority over an API key" (OpenHands ACP agents, Authentication)
- "Prices listed reflect provider rates with no markup" (OpenHands LLM provider)
- "ACP providers let you use goose with your existing Claude Code or ChatGPT Plus/Pro subscriptions — no per-token API costs." (goose ACP Providers)
- "Uses your Claude subscription limits instead of API token billing." (Cline, Claude Code provider)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-098: goose credentials "can come from a refreshable command" | Confirmed (command-based authentication with refresh interval and timeout) | ✅ confirmed |
| Agents: "the four harness types run headless from service-written config" | OpenHands and goose can also *drive* those harnesses over ACP, but then the harness owns its own credentials and the caller auto-approves permissions | ⚠️ a different composition from ours: the factory must keep credentials in the proxy, not in the harness's login store |

## Relevance to our framework
- **Pattern A, uncontested:** BYOK through an adapter layer (LiteLLM, AI SDK), with a gateway option and a vendor's own metered proxy at list price.
- **Pattern B, sanctioned where the provider says so:** direct subscription OAuth for ChatGPT and Copilot.
- **Pattern C, contested once hosted:** delegating to the vendor's CLI over ACP so its subscription login is reused. On the user's own machine this matches Anthropic's "unmodified binary signed in by the end user". Copying a Pro/Max OAuth token or `auth.json` into a container or cloud backend that a platform runs for automation is what Anthropic's usage policy says plan limits do not assume (S-471). For Codex, OpenAI's doc only names copying `auth.json` as a headless fallback for a person's own machine (S-473).
- **Lightest adoption:**
  - Keep the four harness types driven headless by the service, with the model key injected by the proxy (identity).
  - Do **not** adopt ACP login reuse for lane runs. Record it as a "door" pattern instead: a person may run their own Claude Code or Codex locally against our MCP door on their own plan.
- **Values:**
  - *Doors, not a harness* is served by Pattern C at the edge.
  - *Safe by structure* argues against Pattern C inside runs: the vendor's login store would sit in the sandbox, and ACP permission requests would be auto-approved.
