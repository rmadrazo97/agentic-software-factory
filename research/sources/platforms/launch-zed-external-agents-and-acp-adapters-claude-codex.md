# Zed "External Agents" docs + the ACP adapters `claude-agent-acp` (Claude Agent SDK) and `codex-acp` (Codex CLI)

> **Source record**
> - **ID:** S-491
> - **Author / org:** Zed Industries (Zed docs); Agent Client Protocol project (adapter READMEs on GitHub)
> - **Type:** platform/repository (editor documentation + two open-source adapters)
> - **Date:** living docs and READMEs, undated; read 2026-11-30
> - **URL:** https://zed.dev/docs/ai/external-agents (read as `.md`) ; https://github.com/agentclientprotocol/claude-agent-acp (README) ; https://github.com/agentclientprotocol/codex-acp (README)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Zed External Agents page and both READMEs (the adapters' linked sub-docs, e.g. auth-status and AIR extensions, were not read)
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (Zed docs copyrighted; adapters are Apache-2.0 per their contribution policy, but only paraphrase and short quotes are used)

## Summary
Zed is the reference ACP client and states the terms position plainly: an External Agent "usually owns its own runtime, auth, model selection, tools, and native configuration", and "billing, legal terms, retention, and data handling are between you and the agent provider". Agents are installed from the ACP Registry or declared as a custom `agent_servers` entry (command + args + env). Claude and Codex reach ACP through adapters: `claude-agent-acp` wraps the official **Claude Agent SDK** and ships or points at the **official `claude` CLI**; `codex-acp` starts the **Codex App Server** and offers ChatGPT login, an API key, or a client-provided gateway. Both accept client-provided MCP servers per session. Zed's own MCP servers "may be forwarded" to external agents, and agents also read their native MCP config. This is the pattern for launching a person's logged-in agent from a third-party app without touching their credentials.

## Detailed notes

**Zed: External Agents page**
- External Agents integrate over ACP; Zed hosts the thread (Agent Panel, Threads Sidebar). For running a CLI/TUI as-is there is a separate "Terminal Threads" feature.
- Terms boundary: billing, legal terms, retention and data handling are between the user and the agent provider; "Zed does not charge for External Agents".
- Install from the ACP Registry (`zed: acp registry`, or Agent Settings > External Agents > Add Agent). Common agents: Claude, Codex, OpenCode, Copilot, Cursor, Pi. Extension-provided agents are deprecated and migrated to registry equivalents.
- *Claude Agent:* owns its own auth and billing; an Anthropic API key set for Zed's own agent does not configure it. The user runs `/login` in a Claude Agent thread and authenticates "with an API key or with Claude Code where supported". `CLAUDE.md` may be read directly.
- *Codex:* owns auth and billing; may support ChatGPT login, Codex API keys, OpenAI API keys or native config; change auth via Codex's own login/logout.
- *Gemini CLI:* owns its auth (Google, Vertex AI or another Gemini flow). Exception to the boundary: if no `GEMINI_API_KEY`/`GOOGLE_AI_API_KEY` is in the agent's environment and the user set a key for Zed's Google AI provider, Zed passes that key to Gemini CLI as `GEMINI_API_KEY`.
- *OpenCode, Copilot, Cursor, Pi, Poolside:* each owns its auth; Poolside's thread offers "Log in to Poolside", which runs `pool login` in a terminal (the ACP `terminal` auth type).
- *Configuration boundaries table:* model/provider config and auth/keys/subscriptions are "usually owned by the External Agent"; Zed agent profiles and Zed Skills do not apply; native skills depend on the agent; **Zed MCP servers "may be forwarded over ACP"**; native MCP config may also be read; tool permissions: Zed's forwarding permissions may apply, native ones depend on the agent.
- *Remote projects:* external agents may read credentials locally, remotely or via their own sign-in; check each agent for SSH or dev containers.
- *Custom agents:* `agent_servers.<name>` with `type: custom`, `command`, `args`, `env`.
- *Import threads:* Zed can import existing sessions from configured agents over ACP into its history.
- *Debugging:* `dev: open acp logs` shows the messages between Zed and the agent.

**`claude-agent-acp` README**
- Implements an ACP agent "by using the official Claude Agent SDK"; supports @-mentions, images, tool calls with permission requests, edit review, TODO lists, subagent transcripts, terminals, custom slash commands.
- **Client MCP servers** are supported, including servers the client serves over the ACP connection (MCP-over-ACP). Where an organisation's managed settings (`disableSideloadFlags`) block side-loaded servers, the session starts without them and says so.
- Runs `/mcp` and `/plugin` operations through the SDK control API because Claude Code refuses them in SDK mode.
- Standalone executables bundle two files: `claude-agent-acp` and **the Claude CLI (`claude`) it runs**; `CLAUDE_CODE_EXECUTABLE` points at a Claude CLI you already have. Warning: with `CLAUDE_CODE_EXECUTABLE`, a session's MCP servers go on the CLI's command line, where other users of the machine can read their `env` and `headers`; the bundled CLI gets them over stdin.
- Serves ACP v1 and v2 (preview); session cursors, fork, idempotent prompts.
- Licence: contributions accepted under Apache-2.0, no CLA.

**`codex-acp` README**
- A stdio ACP agent that "starts the Codex App Server, translates ACP requests into Codex operations, and maps Codex events back".
- Authentication methods advertised at initialisation: **ChatGPT login** (hidden with `NO_BROWSER=1` for remote or browserless environments), **API key** (`CODEX_API_KEY`, falling back to `OPENAI_API_KEY`), and a client-provided OpenAI-compatible **gateway** when the client opts in. Clients can query auth status before starting a session.
- Client-provided MCP servers over stdio, HTTP or MCP-over-ACP; session options for model, reasoning effort, approval, sandbox mode and permission profiles; `INITIAL_AGENT_MODE` (`read-only`, `workspace-write`, `agent`, `agent-full-access`, or a permission profile).
- The npm package bundles a compatible `@openai/codex`; `CODEX_PATH` selects another Codex binary. `CODEX_CONFIG` merges a JSON object into the session config.

## Key quotes
- "External Agents run through their own process and provider relationship. Billing, legal terms, retention, and data handling are between you and the agent provider." (Zed, External Agents)
- "Claude Agent owns its own authentication and billing." (Zed, Claude Agent)
- "Zed-configured MCP servers may be forwarded to External Agents over ACP." (Zed, MCP)
- "This tool implements an ACP agent by using the official Claude Agent SDK" (claude-agent-acp README)
- "`codex-acp` is a stdio ACP agent server. It starts the Codex App Server, translates ACP requests into Codex operations, and maps Codex events back into the client." (codex-acp README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-471/S-478: Anthropic allows an end user to sign in to the unmodified Claude Code binary with their own subscription; it bars third parties from offering Claude.ai login or holding tokens | The Claude adapter drives the official SDK and the official `claude` CLI; login happens in the agent (`/login`), not in Zed. Whether this SDK-based adapter counts as "the unmodified binary" or as an Agent SDK product (which Anthropic says should use API keys unless approved) is not addressed by either source | ⚠️ grey zone for Claude subscriptions specifically; API-key login is unambiguous |
| S-473/S-482: OpenAI allows ChatGPT plans in other apps under conditions | `codex-acp` offers ChatGPT login run by Codex itself, plus API key and gateway | ✅ consistent |
| S-484: Google forbids using Gemini CLI OAuth from third-party software | Zed launches the unmodified Gemini CLI, which logs in itself; Google's own Gemini CLI docs point to Zed and JetBrains via the ACP Registry (see S-493). Zed's fallback of passing its own Google AI key as `GEMINI_API_KEY` is key-based, not OAuth | ✅ consistent: launching the CLI is not the banned "direct access" |

## Relevance to our framework
- **(a) Pattern:** the editor as **launcher, not broker**: the person's agent keeps its own login, billing and config; the launcher passes only a working directory, MCP servers and a prompt, and documents that terms are between user and provider. Zed's one exception (handing its own stored key to Gemini CLI) shows the line a launcher must not cross with subscription tokens.
- **(b) Lightest adoption:** our door adds nothing for Zed or JetBrains users: they add the factory's remote MCP server in their editor, and Zed forwards it to Claude, Codex or Gemini threads. For our own `factory` CLI verb, the lesson is to launch each vendor's **unmodified CLI** (`claude`, `codex`, `gemini`/`agy`, `copilot`, `opencode`, `goose`), not an SDK-based wrapper, because Anthropic's explicit allowance names "the unmodified Claude Code binary" and an SDK wrapper is a grey zone for Claude subscriptions. Never pass `ANTHROPIC_API_KEY` or any key from the factory into the launched agent's environment; Conductor warns that a stray key silently switches billing (S-494).
- **(c) Values:** serves *doors, not a harness* and *seams, not vendors* (one launch seam, one adapter per CLI). *Safe by structure* is served because the factory holds no model credential for `session` work. Strains *thin by default* only if we build an ACP client before a named client asks; one CLI verb with per-agent launch lines is lighter.
