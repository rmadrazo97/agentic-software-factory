# Starting Claude Code and Codex CLI with an MCP server and a prompt: Claude Code "Connect Claude Code to tools via MCP", "CLI reference", "Run Claude Code programmatically"; Codex "Model Context Protocol", "Non-interactive mode", "Developer commands"

> **Source record**
> - **ID:** S-492
> - **Author / org:** Anthropic (Claude Code docs); OpenAI (Codex docs at learn.chatgpt.com)
> - **Type:** platform/repository (product documentation)
> - **Date:** living docs, undated; read 2026-11-30
> - **URL:** https://code.claude.com/docs/en/mcp , https://code.claude.com/docs/en/cli-reference , https://code.claude.com/docs/en/headless (all read as `.md`) ; https://learn.chatgpt.com/docs/extend/mcp , https://learn.chatgpt.com/docs/non-interactive-mode , https://learn.chatgpt.com/docs/developer-commands?surface=cli , https://learn.chatgpt.com/docs/codex/cli (read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Claude Code MCP page (178 KB) read for installing servers, scopes, project-server approval and remote-server authentication; CLI reference read for the commands table and the flags listed below; headless page read for bare mode and trust behaviour. Codex MCP page read for the CLI and `config.toml` sections; non-interactive page read for usage, permissions and authentication; developer-commands page read for prose only (its flag tables are rendered client-side and were not in the Markdown)
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Both CLIs can be started by another program with a factory MCP server and a work-item prompt, without editing the person's own config. **Claude Code:** `claude mcp add` writes a server at local, project (`.mcp.json`) or user scope; for one session, `--mcp-config <file|json>` loads servers and `--strict-mcp-config` ignores all others; `claude "query"` starts an interactive session with an initial prompt and `claude -p` runs once and exits; `--append-system-prompt(-file)` adds standing instructions. Remote MCP servers use OAuth by default (`claude mcp login`). **Codex:** MCP servers live in `~/.codex/config.toml` or a trusted project's `.codex/config.toml` as `[mcp_servers.<name>]` tables (`url`, `bearer_token_env_var`, `http_headers_helper`, `enabled_tools`, per-tool approval modes); `codex mcp add` and `codex mcp login` manage them; any config key can be overridden for one run with `-c key=value`; `codex exec` runs a prompt non-interactively and "reuses saved CLI authentication by default". Both apply a **trust gate** to project-defined MCP servers, with one notable exception: `claude -p` without `--bare` connects a project's `.mcp.json` servers even in an untrusted folder.

## Detailed notes

**Claude Code: adding MCP servers (mcp page)**
- Remote HTTP: `claude mcp add --transport http <name> <url>`, optional `--header`; SSE and WebSocket also supported; `type: streamable-http` accepted as an alias in JSON.
- Local stdio: `claude mcp add [--env K=V] <name> -- <command> [args]`.
- From another client's JSON: `claude mcp add-json <name> '<json>'`.
- *Scopes:* Local (default; this project only; stored in `~/.claude.json`), Project (`.mcp.json` in the repo root, shared via version control), User (all projects; `~/.claude.json`). Administrators can also provide or restrict servers through managed MCP configuration.
- *Project approvals and workspace trust:* a cloned repository cannot approve its own servers; `enableAllProjectMcpServers` committed in the project is ignored in an untrusted folder. Approvals from user settings, managed settings or `--settings` apply even in untrusted folders.
- *Remote authentication:* OAuth 2.0; a 401/403 flags the server in `/mcp`; refresh tokens are used automatically; `claude mcp login <name>` (with `--no-browser` for SSH) runs the flow from the shell; `claude mcp logout` clears it. Static `headers` or a `headersHelper` are the alternative.

**Claude Code: launch flags (CLI reference)**
- `claude "query"`: start an interactive session with an initial prompt. `claude -p "query"`: run via the SDK and exit.
- `--mcp-config`: load MCP servers from JSON files or strings; with `-p` it waits up to `MCP_TIMEOUT` (30 s default) for servers to connect.
- `--strict-mcp-config`: skip servers from `.mcp.json`, `~/.claude.json` or plugins and load only those passed with `--mcp-config`.
- `--append-system-prompt` / `--append-system-prompt-file`: add text to the default system prompt; `--system-prompt(-file)` replaces it.
- Also: `--permission-mode` (`default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`), `--allowedTools`, `--max-turns` and `--max-budget-usd` (print mode only; budget is a client-side estimate), `--name`, `--worktree` (isolated git worktree, can branch from a PR), `--settings`, `--plugin-dir` (load a plugin for one session), `--add-dir`.
- `--bare`: skips auto-discovery of hooks, skills, plugins, MCP servers and CLAUDE.md for faster scripted calls.

**Claude Code: programmatic runs (headless page)**
- Without `--bare`, a `-p` session runs the project's `.claude/settings.json` hooks and connects its `.mcp.json` servers "even in a folder you've never trusted", with no trust dialog or per-server approval.
- Bare mode "doesn't use your subscription login": it never reads OAuth credentials or the keychain and needs `ANTHROPIC_API_KEY`, an `apiKeyHelper`, or a cloud provider's credentials. (By implication a normal `-p` run uses the stored login; S-471 records that `claude -p` on a plan draws on subscription limits.)

**Codex: MCP (Model Context Protocol page)**
- Config in `config.toml`: `~/.codex/config.toml` by default, or project-scoped `.codex/config.toml` for **trusted projects only**.
- CLI: `codex mcp add <name> [--env K=V] -- <stdio command>`; `codex mcp add <name> --url <url>` for remote servers, with OAuth client options; `codex mcp list`; `codex mcp login <name>` (and `--no-browser`). The TUI and the IDE extension share the same config.
- Stdio fields: `command`, `args`, `env`, `env_vars` (forward named variables), `cwd`.
- Streamable HTTP fields: `url`; `auth` (`oauth` default, or `chatgpt` to use the ChatGPT session for the trusted first-party ChatGPT origin); `bearer_token_env_var`; `http_headers`; `env_http_headers`; `http_headers_helper` (a local command that prints headers, refreshed once after a 401/403).
- Other options: `startup_timeout_sec`, `tool_timeout_sec`, `enabled`, `required` (fail startup if not ready), `enabled_tools`/`disabled_tools`, `default_tools_approval_mode` (`auto`, `prompt`, `writes`, `approve`) and per-tool `approval_mode`.

**Codex: non-interactive mode and commands**
- `codex exec "<task>"` for scripts and CI; `--ephemeral` keeps no rollout files; `--json` streams JSONL events; `-o` writes the final message; `--output-schema` asks for JSON-Schema output; `codex exec resume --last` continues a run.
- Default sandbox is read-only; `--sandbox workspace-write` allows edits; `--full-auto` is no longer supported (use `--sandbox workspace-write` or `--approve-for-me`).
- Project config and project-defined MCP servers load only for trusted projects, even in a writable sandbox; `--trust` saves trust.
- Auth: `codex exec` "reuses saved CLI authentication by default"; in CI an API key (`CODEX_API_KEY`) is the recommended default; ChatGPT-managed auth in CI is an advanced path, and `~/.codex/auth.json` must be treated like a password.
- Developer commands: the CLI inherits defaults from `~/.codex/config.toml`, and `-c key=value` overrides take precedence for that invocation. `codex` with no subcommand starts the TUI; first run offers **Sign in with ChatGPT** (CLI page).

## Key quotes
- "Skip the MCP servers configured in places such as `.mcp.json`, `~/.claude.json`, or a plugin, and load the ones you pass with `--mcp-config`." (Claude Code CLI reference, `--strict-mcp-config`)
- "A cloned repository can't approve its own servers" (Claude Code MCP, Project server approvals and workspace trust)
- "Without `--bare`, a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted." (Claude Code headless)
- "`codex exec` reuses saved CLI authentication by default." (Codex, Non-interactive mode)
- "Any `-c key=value` overrides you pass at the command line take precedence for that invocation." (Codex, Developer commands)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-096: Codex CLI has exec mode and extension points | `codex exec`, `codex mcp add/login`, `[mcp_servers]` tables, `-c` overrides, trusted-project gate | ✅ confirmed, with current flags (`--full-auto` removed) |
| ADR-0003: the CLI door ships with an Agent Skill so a person's agent can use it | Both CLIs can load a skill/plugin or system-prompt addition per session (`--plugin-dir`, `--append-system-prompt-file`) and an MCP server per session (`--mcp-config`) without changing user config | ✅ consistent; the launch flags make the skill and server one command |
| Model access: people's seats work through the doors; the factory never sees the login | Both CLIs use their own stored login when started normally; Claude's bare mode refuses OAuth and needs a key | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** **per-session injection**: start the person's unmodified CLI with the factory MCP server and the item brief on the command line, leaving their saved config and login untouched. Claude: `claude --mcp-config <factory.json> --append-system-prompt-file <brief> "<first prompt>"` (interactive). Codex: `-c mcp_servers.factory.url=...` style overrides (the `-c` mechanism is documented; the exact key path follows the `[mcp_servers.<name>]` table) and the prompt in the TUI or `codex exec`.
- **(b) Lightest adoption:** one `factory start <item>` CLI verb that (1) fetches the item's brief through the API, (2) writes a temporary MCP JSON naming the factory's remote MCP URL (no token: the CLI runs its own OAuth via `claude mcp login`/`codex mcp login`, per identity), (3) execs the person's chosen CLI interactively in the item's worktree. Launch interactively, not with `-p`/`exec`, so a person is present; if `-p` is ever used, add `--strict-mcp-config` so an untrusted repo's `.mcp.json` cannot ride along. Never set `ANTHROPIC_API_KEY`/`CODEX_API_KEY` from the factory: the seat pays, and the work opens a `session` pull request through the normal gates.
- **(c) Values:** serves *doors, not a harness* (no new UI; the person's agent) and *thin by default* (no new kind or field; one verb over existing door actions). *Safe by structure*: the trust gates and `--strict-mcp-config` are the structural controls; the factory MCP server's own OAuth and contributor tiers bound what the session can do. *Seams, not vendors*: the verb holds a small per-agent launch table, which is configuration, not code paths in the service.
