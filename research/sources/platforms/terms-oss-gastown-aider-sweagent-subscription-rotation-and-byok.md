# Model access at the edges: Gas Town (multi-account Claude Code quota rotation, "subscription preferred" routing), Aider (Copilot token reuse, OpenRouter OAuth onboarding) and SWE-agent (LiteLLM BYOK, multiple keys for parallel runs)

> **Source record**
> - **ID:** S-477
> - **Author / org:** Gas Town (`gastownhall/gastown`, Steve Yegge and contributors); Aider (`Aider-AI/aider`); SWE-agent (`SWE-agent/SWE-agent`, Princeton/Stanford authors)
> - **Type:** platform/repository
> - **Date:** Gas Town repo as of the commit of 2026-11-12; Aider repo as of the commit of 2026-05-22; SWE-agent repo as of the commit of 2026-07-16
> - **URL:** https://github.com/gastownhall/gastown (files read: `internal/cmd/quota.go` and `internal/cmd/account.go` help text, `docs/design/agent-api-inventory.md` §4, §5 and §21, `docs/design/model-aware-molecules.md` §1 to §5.1, `README.md` scheduler section) (+ https://github.com/Aider-AI/aider files `aider/website/docs/llms/github.md`, `openrouter.md`, `aider/onboarding.py` function headers; https://github.com/SWE-agent/SWE-agent files `docs/installation/keys.md`, `docs/config/models.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. The named Gas Town design sections and command help were read in full, but the rotation code itself only by function name as the design doc cites it. The Aider Copilot page was read in full; its onboarding OAuth only by function names and docstrings. The SWE-agent keys page and the caching section of models.md were read in full.
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes plus short quotes (licenses: all three MIT, which would permit more)

## Summary
These three open-source projects show the ends of the range. **SWE-agent** is plain BYOK: any LiteLLM provider, keys in `.env`, cost limits per instance, and **several API keys** to run more parallel instances. **Aider** is BYOK through LiteLLM, with an OpenRouter OAuth (PKCE) flow when no key is found. Its GitHub Copilot recipe has users copy the `oauth_token` from a JetBrains IDE's Copilot login and send `Copilot-Integration-Id: vscode-chat`. The docs claim this is within Copilot's rules, but the identifier names another client. **Gas Town**, an open-source multi-agent "software factory" that orchestrates many Claude Code sessions, prefers subscription access over API keys "for cost reasons". It keeps a **pool of Claude Code accounts**, scans terminal panes for rate-limit messages, and **rotates sessions to fresh accounts** by swapping OAuth credentials in the macOS Keychain, proactively before a hard 429. That is the pattern provider terms most directly contest: plan limits that assume "ordinary, individual usage" (S-471).

## Detailed notes
**SWE-agent**
- Supports every model LiteLLM supports. Keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `TOGETHER_API_KEY`, ...) go in a `.env` file.
- Local models and LiteLLM proxies work through `api_base` and an `openai/...` model name.
- *Cost control:* `per_instance_cost_limit` and `total_cost_limit`. Local models need these set to 0 (plus `per_instance_call_limit`) or a custom `litellm_model_registry` with prices, because the cost calculator would otherwise error.
- *Parallelism vs keys:* Anthropic gives four cache breakpoints per key and one run needs two, so the docs say only two parallel `run-batch` instances fit per key. "To support more parallel running instances, supply multiple keys."

**Aider**
- LiteLLM is loaded lazily. Provider pages cover OpenAI, Anthropic, Gemini, Bedrock, Vertex, Azure, OpenRouter, Ollama, LM Studio and OpenAI-compatible servers.
- *Onboarding:* if no key is found, `offer_openrouter_oauth` starts an OpenRouter OAuth flow (PKCE, local callback port 8484 to 8584) and uses the resulting key with a default OpenRouter model.
- *GitHub Copilot page:*
  - Set `OPENAI_API_BASE=https://api.githubcopilot.com` and `OPENAI_API_KEY=<oauth_token>`.
  - The token is copied from `~/.config/github-copilot/apps.json` after signing in to Copilot from any JetBrains IDE. Tokens from the Neovim copilot.lua plugin may lack scopes.
  - Model discovery calls `/models` with header `Copilot-Integration-Id: vscode-chat`.
  - The FAQ says calls are billed through the Copilot subscription, that Copilot docs "explicitly allow third-party 'agents' that hit this API", and that Aider uses the REST endpoint with no web-UI scraping.
  - The page links no Copilot terms supporting this. GitHub's own metrics treat the integration ID as self-reported, "best-effort" (S-474).

**Gas Town**
- *Accounts:* `gt account add|list|default|status` manages "multiple Claude Code accounts". The help text gives the example of personal vs work, chosen per spawn or globally.
- *Quota rotation:* `gt quota status|scan|rotate|clear|watch`.
  - `rotate` scans tmux sessions for rate-limit indicators, picks available accounts in LRU order, swaps macOS Keychain credentials, restarts the blocked session, and sends `/resume`.
  - `rotate --from <account>` rotates preemptively. `watch` polls (default every 5 minutes) and rotates "before hard 429".
- *Design inventory (§4, §5, §21):*
  - Rate-limit detection is regex over the bottom 20 lines of the pane.
  - The keychain swap is macOS-only and edits the undocumented `oauthAccount` field in `.claude.json`.
  - A per-account `CLAUDE_CONFIG_DIR` isolates config (`~/.claude-accounts/<handle>/`).
  - The doc itself lists these as fragile: undocumented fields, naming conventions, full restarts.
- *Model-aware molecules (design):*
  - User story US-001 wants Claude Code subscription "automatically preferred over API keys due to cost reasons".
  - Routing treats subscription access as cost $0, takes prices for API models from OpenRouter's public model list, and models Claude Code as an **access method** (`SubscriptionEligible`, `AccessType: "subscription"`), not a model.
- *Scheduler:* `scheduler.max_polecats` batches dispatch to avoid exhausting API rate limits.

## Key quotes
- "To support more parallel running instances, supply multiple keys as described below." (SWE-agent, docs/config/models.md)
- "The Copilot docs explicitly allow third-party “agents” that hit this API – aider is playing by the rules." (Aider, llms/github.md FAQ)
- "Rotate rate-limited sessions to available accounts." (Gas Town, `gt quota rotate` help)
- "I want to configure Claude Code subscription so that it is automatically preferred over API keys due to cost reasons." (Gas Town, model-aware-molecules.md US-001)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-410: mini-SWE-agent has per-task limits | SWE-agent has `per_instance_cost_limit`, `total_cost_limit` and `per_instance_call_limit` | ✅ consistent |
| Cost: "No model is ever free"; flat-rate plans count at list price | Gas Town's router treats subscription access as cost $0 and prefers it | ⚠️ the opposite choice; ours is deliberate |
| Shared keys undercount and let the provider cap cut steps (cost) | SWE-agent spreads load over several keys for caching limits; Gas Town spreads it over several subscription accounts | ⚠️ both multiply credentials to get around per-credential limits |

## Relevance to our framework
- **Pattern to reject:** credential multiplication to escape per-credential limits. That means account pools with automatic rotation on 429, or a token lifted from another client together with that client's integration ID. It is the clearest "contested" pattern in the open-source field. It also depends on undocumented internals (Keychain naming, `.claude.json` fields) that break on vendor updates.
- **Pattern to keep:** SWE-agent's plain BYOK with hard cost limits, and the lesson that per-key provider limits (caching, rate tiers) shape parallelism.
- **Lightest adoption:**
  - No new surface. Add two lines to the compliance sheet: "one dedicated key per provider workspace; no account pools or rotation", and "no credential taken from another product's login store".
  - Treat "provider rate limit reached" as the existing queue-and-wait outcome (cost caps, security 6), never a reason to switch credential.
- **Values:**
  - *Safe by structure* is served: one registered credential per provider, and a run cannot widen it.
  - *Autonomy inside bounds* is served: limits are bounds, not obstacles to route around.
  - Strains Gas Town-style throughput. We accept that per the "Autonomy vs safe" tension.
