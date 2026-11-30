# Agent Client Protocol (ACP) docs: Introduction, Architecture, Agents, Clients, ACP Registry, Session Setup (MCP servers, system prompt), Authentication and Security Considerations

> **Source record**
> - **ID:** S-490
> - **Author / org:** Agent Client Protocol project (agentclientprotocol.com; GitHub org `agentclientprotocol`)
> - **Type:** platform/repository (protocol specification and ecosystem docs)
> - **Date:** living docs, no page dates; read 2026-11-30 (protocol v1 stable, v2 in preview)
> - **URL:** https://agentclientprotocol.com/get-started/introduction (+ /get-started/architecture, /get-started/agents, /get-started/clients, /get-started/registry, /protocol/v1/session-setup, /protocol/v1/authentication, /protocol/v1/security; all read as `.md` via https://agentclientprotocol.com/llms.txt)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for Introduction, Architecture, Agents, Authentication (first half: method types) and Security Considerations; 🟡 Session Setup read for session creation, the MCP-servers section and its security notes, and the system-prompt section heading only; Clients (40 KB) and Registry read as lists, not every entry; v2 pages not read
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (documentation treated as copyrighted; the adapters are Apache-2.0)

## Summary
ACP is a JSON-RPC protocol between a **client** (an editor, desktop app, CLI or orchestrator) and a **coding agent**, modelled on LSP. For local use the client starts the agent as a **subprocess over stdio**; remote (HTTP/WebSocket) is "a work in progress". Three properties make it the standard way for a third-party app to launch a person's own logged-in agent: (1) on `session/new` the client passes a **working directory and a list of MCP servers** the agent should connect to, so a launcher can hand the agent its tools without editing the agent's config; (2) **authentication stays with the agent**: the agent advertises login methods, and in the default `agent` type the agent runs its own login; in the `terminal` type the client just runs the agent's login command in a terminal; the client never needs the token; (3) a large ecosystem: about 50 agents listed (Claude via an Agent SDK adapter, Codex via an adapter, Gemini CLI, GitHub Copilot, Cursor, goose, OpenCode, Cline, Junie, Kiro, Qwen Code, OpenHands and more), about 46 in the curated **ACP Registry**, and about 190 client entries (Zed, JetBrains, Neovim, Emacs, VS Code extensions, Obsidian, many desktop orchestrators, Slack/Telegram bridges). The security page is explicit that ACP does not sandbox the agent and that permission prompts are advisory.

## Detailed notes

**Introduction and architecture**
- Problem: every agent-editor pair needed custom integration; ACP decouples them so "agents that implement ACP work with any compatible editor".
- Assumes the user is mainly in their editor and reaches out to agents for tasks.
- Local agents: subprocess of the client, JSON-RPC over stdin/stdout. Remote agents: HTTP or WebSocket; full remote support still in progress.
- Re-uses MCP's JSON types where it can; adds coding-UX types such as diffs. User-facing text is Markdown.
- Design principles: MCP-friendly, UX-first, and "Trusted": it assumes you use an editor to talk to a model you trust; the editor gives the agent local files and MCP servers.
- The editor boots the agent on demand; one connection can hold several concurrent sessions; agents stream updates as notifications and can make requests back (e.g. ask permission for a tool call).
- **MCP:** the editor usually has user-configured MCP servers and passes their configuration to the agent with the prompt, and the agent connects to them directly. An editor that wants to export its own tools provides its own MCP server in that configuration (a small stdio proxy can tunnel back to the editor). An RFD, "MCP-over-ACP", carries MCP over the ACP connection itself.

**Session setup**
- After `initialize`, the client calls `session/new` with `cwd` and `mcpServers`; the agent connects to those MCP servers and returns a `sessionId`. `session/load` (history replay) and `session/resume` are capabilities.
- `session/new` may fail with `auth_required` until the client completes the authentication flow.
- MCP transports: every agent **must** support stdio servers (`name`, absolute `command`, `args`, `env`); HTTP and SSE are optional capabilities checked at initialisation, and new agents **should** support HTTP.
- A `systemPrompt` capability lets clients add system-level instructions on `session/new`/`load`/`resume` (section heading and first lines read only).
- MCP-server security notes: `env` and `headers` are credentials; agents should launch servers without a shell, never echo `env`/`headers` into updates, logs, model context or command lines, and send headers only to the configured origin; clients should not send a stdio server taken from workspace files or agent output until the user approved the exact command; clients that persist `mcpServers` should keep credentials in OS secret storage.

**Authentication**
- Agents list `authMethods` in the `initialize` response; `logout` is an optional capability.
- Default method type `agent`: "the Agent handles authentication itself"; the client only sends the method id to `authenticate`.
- Type `terminal`: the client launches the configured agent program interactively for login, then reconnects and initialises again.
- The registry includes only agents that support authentication.

**Agents, clients, registry (ecosystem)**
- *Agents page* (about 50 entries): includes Claude Agent "via Zed's SDK adapter" (now `agentclientprotocol/claude-agent-acp`), Codex CLI "via ACP's adapter" (`codex-acp`), Gemini CLI, GitHub Copilot (public preview since 2026-01-28), Cursor, goose, OpenCode, Cline, Junie (JetBrains), Kiro CLI, Kimi CLI, Mistral Vibe, Qwen Code, OpenHands, Factory Droid, Augment, Pi (via adapter), Poolside, Docker cagent.
- *Clients page* (about 190 bullet entries in sections Editors and IDEs, CLI and TUI, Desktop and Web, Notebook and data tools, Mobile, Messaging, Frameworks, Connectors): Zed, JetBrains, Neovim (CodeCompanion, avante.nvim and others), Emacs (agent-shell), several VS Code extensions, Qt Creator, Sublime, Obsidian plugins; many local multi-agent workbenches that run Claude Code, Codex, Gemini CLI and OpenCode "on their own login" in git worktrees (e.g. Orca, Acpira, Daruda, Capsule, Gerdr); GitKraken's Kepler; Devin Desktop; workflow runners such as `acp-runner` (prompt steps plus shell checks from one `agent.yaml`) and schedulers (Kronos, CompozyOS); messaging bridges (AgentConnect: Slack, Telegram, Discord, GitHub, GitLab).
- *Registry:* "the easiest way to find and install ACP-compatible agents"; a curated GitHub repo; 46 cards on the page read, including Claude Agent, Codex, Cursor, Devin CLI, Factory Droid, Cline, Auggie, Cortex Code.

**Security considerations (trust model)**
- "The Agent runs with whatever permissions its process is given. ACP itself does not sandbox it."
- Permission requests are advisory; the agent performs its own operations and is responsible for honouring the user's choice.
- `clientInfo`/`agentInfo` are self-reported; clients should identify the agent from their own launch configuration.
- Out of scope: malicious agent binaries, prompt-injection detection, OS sandboxing.
- Agents should ask before sending data off the machine after reading untrusted content, and before writing files that control execution (hooks, agent settings, MCP config).
- Intermediaries (proxies) see every message and should not answer permission requests for the user except under user-configured policy; an agent serving several users should scope sessions and prompts per user.
- Credentials must not go in `_meta`; session and tool-call IDs are not credentials.
- Residual risk: a user can approve a harmful operation, and injection can steer allowed operations.

## Key quotes
- "The Agent Client Protocol (ACP) standardizes communication between code editors/IDEs and coding agents and is suitable for both local and remote scenarios." (Introduction)
- "Local agents run as sub-processes of the code editor, communicating via JSON-RPC over stdio." (Introduction)
- "Commonly the code editor will have user-configured MCP servers. When forwarding the prompt from the user, it passes configuration for these to the agent." (Architecture, MCP)
- "The default authentication method type is `agent`, where the Agent handles authentication itself." (Authentication)
- "The Agent runs with whatever permissions its process is given. ACP itself does not sandbox it." (Security, Trust model)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-476: OpenHands and goose drive Claude Code, Codex and Gemini CLI over ACP so the user's login is reused | The protocol leaves auth to the agent (`agent` and `terminal` method types), so a client can launch an agent that uses its own stored login | ✅ confirmed at protocol level |
| ADR-0003: the CLI and MCP doors are "thin clients of the same API"; people keep their own tools | ACP is a second, already-standard way for a tool to start a person's agent and hand it MCP servers per session | ✅ consistent; ACP is not in our design yet |
| Model access: "the factory never sees their login" | With ACP the launcher never receives the token; the agent logs in itself | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** "launch, don't host": a client starts the person's own agent binary as a local subprocess, passes `cwd` + `mcpServers` (+ optional system prompt) per session, and leaves login, billing and model choice to the agent. The person's subscription does the model work; the client never holds a token.
- **(b) Lightest adoption:** no ACP client of our own in v1. Our `factory` CLI verb (e.g. `factory start <item>`) only needs each agent's native launch flags (S-492, S-493). ACP becomes the one generic adapter later: a single code path that can start any of ~50 registry agents with the factory MCP server in `mcpServers` and the item brief as the first prompt, instead of one adapter per CLI. Keep it as a "watch, adopt on a named client" item: v1 is stable, v2 and remote transport are not.
- **(c) Values:** serves *doors, not a harness* (people keep Zed, JetBrains, Neovim or their CLI) and *borrow proven parts* (a standard protocol, not our own). *Safe by structure* is strained if anyone tries to use ACP for lane runs: ACP does not sandbox and its permission prompts are advisory, so an ACP-launched session is a human `session` lane on the person's machine, never an autonomous run. The MCP-server security rules (credentials in `env`/`headers`, user approval of stdio commands) fit identity's rule that the factory MCP door authenticates each person by OAuth rather than a static token in a config file.
