# Starting Gemini CLI / Antigravity CLI, GitHub Copilot CLI, OpenCode and goose with an MCP server and a prompt, and as ACP agents: Gemini CLI docs (CLI reference, MCP servers, ACP mode, ToS), Antigravity "MCP", Copilot CLI "ACP server", "Adding MCP servers", "Running Copilot CLI programmatically", "Command reference"; OpenCode "CLI", "MCP servers", "ACP"; goose "CLI commands"

> **Source record**
> - **ID:** S-493
> - **Author / org:** Google (Gemini CLI repo docs, Antigravity docs); GitHub (Copilot CLI docs); OpenCode (Anomaly); goose (Agentic AI Foundation)
> - **Type:** platform/repository (product documentation)
> - **Date:** living docs, undated; read 2026-11-30 (Copilot ACP support in public preview since 2026-01-28)
> - **URL:** https://github.com/google-gemini/gemini-cli (docs/cli/cli-reference.md, docs/tools/mcp-server.md, docs/cli/acp-mode.md, docs/resources/tos-privacy.md, docs/ide-integration/index.md, README) ; https://antigravity.google/docs/mcp ; https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server , https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers , https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically , https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference (read via the docs article API) ; https://opencode.ai/docs/cli , https://opencode.ai/docs/mcp-servers , https://opencode.ai/docs/acp ; https://goose-docs.ai/docs/guides/goose-cli-commands
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Gemini CLI docs read from a shallow clone of the repo (CLI-reference tables for flags and `gemini mcp`, MCP config section headings and fields, ACP-mode page start, ToS header); Antigravity MCP page read only through a summarising fetcher (its JS-rendered ACP and headless pages could not be fetched); Copilot ACP-server page read to the transport sections, MCP page and programmatic page in full, command reference (479 KB) grepped for MCP and prompt flags only; OpenCode CLI and MCP pages read in full, ACP page extracted from HTML; goose CLI page read for `session`, `run`, `recipe deeplink` and `acp`
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (Gemini CLI docs sit in an Apache-2.0 repo, but only paraphrase is used; the others are copyrighted)

## Summary
All four remaining agents can be launched by another program with an MCP server and a first prompt, and all four can run as **ACP agents** that keep their own login. **Gemini CLI** (now for Code Assist Standard/Enterprise and paid API/Vertex keys only; individuals and Google AI Pro/Ultra moved to **Antigravity CLI `agy`**) takes `-p` (one-shot) or `-i` (prompt then interactive), `mcpServers` in `settings.json` or `gemini mcp add`, `--allowed-mcp-server-names`, and `gemini --acp`. Its ToS bans directly accessing the services behind Gemini CLI with third-party software, while its own docs point users to Zed and JetBrains via the ACP Registry (our reading: launching the CLI is sanctioned; reusing its OAuth from other software is not). **Copilot CLI** has `-p`, `-i PROMPT`, `--additional-mcp-config` for one session, `copilot mcp add`, per-repo `.mcp.json`/`.github/mcp.json` behind folder trust, and `copilot --acp` (public preview) whose listed use cases include "custom frontends" and "multi-agent systems". **OpenCode** has `opencode run`, `opencode mcp add`, and `opencode acp`, which uses the provider credentials it already has and whose auth method collects none. **goose** has `goose session/run --with-streamable-http-extension <url>`, `--text`, `--system`, recipes with shareable deeplinks, and `goose acp`.

## Detailed notes

**Gemini CLI (repo docs)**
- README banner: "Enterprise Code Assist only"; free and Google AI Pro/Ultra users moved to Antigravity CLI (`agy`) on 2026-06-18; not tuned for Gemini 4+ (see S-101, S-484).
- Flags: `-p/--prompt` (forces non-interactive), `-i/--prompt-interactive` (run a prompt and stay interactive), `--approval-mode` (`default`, `auto_edit`, `yolo`, `plan`), `--allowed-mcp-server-names`, `-e/--extensions`.
- MCP: `mcpServers` object in `settings.json` (stdio `command`/`args`/`env`, or `url`/`httpUrl` with `headers`; `includeTools`/`excludeTools`; `trust`). `gemini mcp add <name> <command|url> [--transport http] [--env K=V] [--scope user] [--include-tools ...]`, `gemini mcp list/remove`.
- System prompt override via `GEMINI_SYSTEM_MD`; `GEMINI.md` context files.
- ACP: `gemini --acp` starts ACP mode over stdio JSON-RPC; Gemini CLI is in the ACP Agent Registry; IDE-integration docs point to JetBrains and Zed; ACP clients can expose their own tools to Gemini as MCP.
- ToS page: the software is Apache-2.0 and the terms of the Google service reached apply; directly accessing the services behind Gemini CLI (e.g. Code Assist) with third-party software (example: OpenClaw with Gemini CLI OAuth) violates the terms and may lead to suspension.

**Antigravity CLI (`agy`), MCP page (summarised fetch)**
- Global config `~/.gemini/config/mcp_config.json`; workspace config `<workspace>/.agents/mcp_config.json`; plugins can add their own `mcp_config.json`.
- Remote servers use `serverUrl` (Streamable HTTP only; SSE and `httpUrl` not supported) with optional `headers`; local servers use `command`/`args`/`env`.
- Management is through the interactive `/mcp` overlay or by editing the files; no `add` command was documented on that page.
- The ACP client list (S-490) shows third-party clients running `agy acp`; Google's own ACP and headless pages could not be read.

**GitHub Copilot CLI**
- *ACP server (public preview):* `copilot --acp` (stdio by default, `--stdio`), or `--port 3000` for TCP. Use cases listed: IDE integrations, CI/CD pipelines, "custom frontends", multi-agent systems. Works with a GitHub-authenticated CLI or a configured BYOK provider (`COPILOT_PROVIDER_*`). `session/new` sets only the working directory and MCP servers; tool filters (`--available-tools`, `--excluded-tools`) and `--effort` are fixed when the server starts. Saved sandbox settings and `--sandbox` apply; an enterprise policy that enforces sandboxing overrides `--no-sandbox`.
- *MCP:* `/mcp add` (interactive form) or `copilot mcp add <name> -- <cmd>` / `copilot mcp add --transport http <name> <url>`, stored in `~/.copilot/mcp-config.json`. Per-repo `.mcp.json` (any directory up to the repo root) and committed `.github/mcp.json` load **only after folder trust is confirmed**; prompt mode warns when untrusted workspace config is skipped. `--additional-mcp-config=<json|@file>` adds a server for one session and has the highest precedence; `--disable-builtin-mcps` turns off the built-in set.
- *Prompt start:* `copilot -p "<prompt>"` (or piped stdin) runs non-interactively; `-i PROMPT` starts interactive and runs the prompt. Guidance: least privilege via `--allow-tool`/`--allow-url`, `--no-ask-user` for automation, `-s` for clean output. The Actions example authenticates with `COPILOT_GITHUB_TOKEN` from a personal access token (see S-483 on machine accounts).

**OpenCode**
- `opencode run "<prompt>"` for automation; `opencode [dir]` for the TUI; a shared background server per user account owns sessions, config and permissions (`--standalone` for a private one).
- `opencode mcp add <name> --url <url>` writes to the project config (`--global` for all projects); stdio via `-- <command>`; remote servers use OAuth by default (sign in via `/mcps`); V2 config nests servers under `mcp.servers` in `opencode.jsonc`.
- `opencode acp`: started by the client as a child process; ACP v1 over stdio; starts a private OpenCode server, opens no network port. Example Zed config: `agent_servers.OpenCode = { command: "opencode", args: ["acp"] }`.
- ACP auth: OpenCode uses the provider credentials it already holds; sign in first with `opencode auth login`. Its single auth method `opencode-login` collects no credentials; with terminal-auth support the client runs `opencode acp --login` in a terminal.

**goose**
- `goose session` and `goose run` accept `--with-extension "<stdio command>"` and `--with-streamable-http-extension <url>` (repeatable) to add MCP servers for that session; `--max-turns`.
- `goose run`: `-t/--text` (input text), `-i/--instructions <file>`, `--system <text>` (extra system instructions), `--recipe <file>` with `--params`, `--sub-recipe`, `--interactive` to stay in a session, `--no-session`.
- `goose recipe deeplink <recipe> [-p key=value]` generates a shareable link for a recipe.
- `goose acp` runs goose as an ACP agent over stdio for clients such as Zed; goose uses the system keyring, and keyring prompts can block when the ACP client runs goose without a user present.

## Key quotes
- "Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies." (Gemini CLI, tos-privacy.md)
- "Use the `--acp` option of the `copilot` command to start the CLI's ACP server." (Copilot CLI ACP server)
- "Project-level MCP servers are loaded only after you confirm folder trust on first launch." (Copilot CLI, Adding MCP servers)
- "OpenCode uses the provider credentials it already has." (OpenCode, ACP, Authentication)
- "`--with-streamable-http-extension <URL>`: Add remote extensions over Streamable HTTP" (goose CLI commands, run)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-484: Google forbids subscription OAuth from third-party software | Confirmed; the ban targets "directly accessing the services" with third-party tools. Google's own docs route users to Zed and JetBrains, which launch the unmodified CLI over ACP | ✅ confirmed, with the launch-vs-access distinction |
| S-098: goose has headless runs, recipes and an ACP server | `goose run` with `--text`/`--recipe`, per-session extensions, `goose acp`, recipe deeplinks | ✅ confirmed |
| S-097/S-199: OpenCode is client/server with its own config | `opencode run`, a shared per-user background server, `opencode mcp add`, `opencode acp` with a private server | ✅ confirmed |
| S-483: Copilot CLI in Actions authenticates with a PAT | The programmatic page's example uses `COPILOT_GITHUB_TOKEN` from a PAT secret | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** every major agent CLI now exposes the same three launch hooks: **a first prompt** (`-p`/`-i`, `run -t`), **a per-session MCP server** (`--mcp-config`, `--additional-mcp-config`, `--with-streamable-http-extension`, `-c`), and **an ACP server mode** (`--acp`, `acp`) that keeps the agent's own login. Project-level MCP files load only in trusted folders (Copilot, Codex, Claude interactive).
- **(b) Lightest adoption:** the `factory start <item>` verb keeps a small launch table, one row per agent, e.g. Copilot: `copilot --additional-mcp-config=@<factory.json> -i "<brief>"`; goose: `goose session --with-streamable-http-extension <factory-mcp-url>` then the brief; OpenCode: `opencode mcp add factory --url <url>` once, then `opencode` in the worktree; Gemini: `gemini mcp add factory <url> --transport http` once, then `gemini -i "<brief>"`; Antigravity: a workspace `.agents/mcp_config.json` entry. Per-session flags are preferred over writing to user config. Do not commit a factory `.mcp.json` into client app repos unless the client wants it; trust gates make it a per-person opt-in anyway. Rows are kit, not service code.
- **(c) Values:** serves *doors, not a harness* and *seams, not vendors* (agent choice is one table row). *Safe by structure*: we never copy or read a vendor login file (`~/.gemini/oauth_creds.json`, `auth.json`), which is exactly what Google and Anthropic ban; the CLI authenticates itself. Gemini's split (Code Assist on Gemini CLI, consumer plans on `agy`) is a reminder that the launch table needs a date and a terms note per row, like model-access's sheet.
