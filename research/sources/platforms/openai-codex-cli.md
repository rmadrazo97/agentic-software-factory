# OpenAI Codex CLI (exec mode, SDK, app server, extension points, providers)

> **Source record**
> - **ID:** S-096
> - **Author / org:** OpenAI
> - **Type:** platform/repository (open-source repo + official docs)
> - **Date:** unknown (living repo and docs; latest stable npm `@openai/codex` 0.172.0 on 2026-11-24; GitHub shows 0.174.0-alpha.9 on 27 Nov)
> - **URL:** https://github.com/openai/codex ; docs https://developers.openai.com/codex (index https://developers.openai.com/codex/llms.txt, pages served from learn.chatgpt.com). Pages read: repo `README.md`, `LICENSE`; docs `non-interactive-mode`, `codex-sdk`, `app-server` (intro and transports), `mcp-server` (removal notice), `open-source`, `customization/overview`, `hooks` (intro), `plugins` (intro), `config-file/config-advanced` (providers section), `config-file/config-reference` (`wire_api` entry); npm registry metadata.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: sections above read; subagents, skills, permissions, enterprise configuration-server and GitHub Action pages known only from the docs index. GitHub API blocked here; stars/forks from the rendered GitHub page.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs); the CLI source itself is Apache-2.0

## Summary
Codex CLI is OpenAI's open-source (Apache-2.0, Rust) local coding agent. It offers a scriptable `codex exec` mode for CI, a TypeScript and a Python SDK, an **app-server** JSON-RPC protocol (the same interface that powers the VS Code extension, usable for remote TUIs and custom clients), hooks, skills, plugins, subagents, `AGENTS.md`, MCP client support and configurable model providers. It is very active (multiple alpha builds per day). Two caveats matter for us: custom model providers must speak the **OpenAI Responses API** (`wire_api = "responses"` is the only supported value), and the repository **does not accept external code contributions**, so a fork would have to be maintained alone.

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 136.8k stars, 21.7k forks, 14,349 commits, 5k+ open issues. Licence Apache-2.0 (LICENSE file read).
- npm `@openai/codex`: 6,147 published versions since 2025-04-16 (including alphas); `@openai/codex-sdk` 0.172.0 (2026-11-24). Releases page shows 0.174.0-alpha.5 to alpha.9 between 25 and 27 Nov.
- Open-source scope (docs "Open Source" page): CLI, SDK and app server live in `openai/codex`; skills in `openai/skills`; plugins in `openai/plugins`. The IDE extension and Codex cloud are **not** open source.
- Contribution policy: the repo accepts issues and root-cause analysis but **doesn't accept external code contributions or pull requests**.

### Headless / SDK / server modes
- **`codex exec`** for scripts and CI: progress to stderr, final message to stdout; `--json` event stream; structured output with a JSON schema; resume a non-interactive session. Read-only sandbox by default; `--sandbox workspace-write` or `danger-full-access` to widen; `--full-auto` removed; `--approve-for-me` routes approvals through automatic review. Project config and project MCP servers load only for trusted projects (`--trust`). `--ignore-user-config`, `--ignore-rules` for controlled automation. A git repository is required by default.
- Auth in automation: `CODEX_API_KEY` scoped to the single invocation; docs warn against job-level API-key env vars where repository code runs. A dedicated Codex GitHub Action exists. ChatGPT-plan sign-in is the recommended interactive auth.
- **Codex SDK**: TypeScript (`@openai/codex-sdk`, Node 18+, server-side; start/continue/resume threads) and Python (`pip install openai-codex`, stable, controls the local app-server over JSON-RPC with a pinned CLI runtime).
- **App server** (`codex app-server`): JSON-RPC over stdio (default), Unix socket, or WebSocket (**experimental and unsupported**; non-loopback WebSocket allows unauthenticated connections by default during rollout unless auth flags are set). Supports remote TUI (`codex --remote ws://…`). The removal notice page says the app-server command "is experimental and isn't supported for production workloads".
- `codex mcp-server` (hosting Codex as an MCP server) has been **removed**; Codex remains an MCP **client** (`codex mcp`).

### Extension model
- `AGENTS.md` project guidance (global and per-repo), memories, **skills**, **subagents/custom agents**, **plugins** (bundle skills and MCP servers; one plugin directory shared by ChatGPT and Codex; Codex CLI has a plugin browser), **hooks** (`PreToolUse`, `PermissionRequest`, `PostToolUse`, `UserPromptSubmit`, `SubagentStart/Stop`, `SessionStart`, `Stop`, compaction events; command or MCP-tool hooks; non-managed hooks must be reviewed and trusted), execpolicy **rules**, permission profiles (beta), and enterprise **requirements.toml** / a self-hosted configuration server delivering required settings.

### Model providers
- Built-in providers: `openai`, `ollama`, `lmstudio` (via `--oss`), `amazon-bedrock` (OpenAI models on Bedrock), `gcp` (Vertex AI), plus Azure via a custom provider entry. `openai_base_url` points the built-in provider at an LLM proxy.
- Custom providers (`[model_providers.<id>]`: base URL, env key, headers, gateway OAuth) are allowed, but the config reference states `responses` is the only supported `wire_api`. Non-OpenAI models therefore need a Responses-compatible endpoint or gateway.

### Multi-user / session sharing
- Sessions are local to `$CODEX_HOME`; a docs page covers an NFS-shared Codex home across Linux hosts. Remote TUI over app-server lets one machine host sessions for another client. Team sharing (cloud environments, code review, usage insights) lives in ChatGPT/Codex cloud, which is not open source.

## Key quotes
1. "By default, `codex exec` runs in a read-only sandbox." (Non-interactive mode, Permissions and safety)
2. "`responses` is the only supported value, and it is the default when omitted." (Config reference, `model_providers.<id>.wire_api`)
3. "The app-server command is experimental and isn't supported for production workloads." (Codex MCP server removal page)
4. "It doesn't accept external code contributions or pull requests." (Open Source page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002 lists "Codex CLI" as an implementation of the agent harness seam | Open source (Apache-2.0) with `codex exec`, TS/Python SDKs and an app-server protocol, so it can serve as a harness adapter; model choice is limited to Responses-API-compatible providers | ✅ confirmed, with the provider caveat |

## Relevance to our framework
- **Company size:** solo founders and startups already on ChatGPT plans or the OpenAI API; SMBs on Azure/Bedrock/Vertex with OpenAI models.
- **Build vs reuse:** low build. Roles map to custom agents/subagents, skills to skills (same SKILL.md idea as Claude Code), policies to hooks + rules + requirements.toml, orchestration to the SDK or app-server. Forking is possible under Apache-2.0 but upstream won't take our patches, so treat it as a dependency, not a fork.
- **License and neutrality:** Apache-2.0 (good); provider list is multi-vendor in principle but the Responses-only wire API makes non-OpenAI models depend on a translating gateway.
- **Integration pattern:** a second harness adapter behind the seam: our orchestrator calls `codex exec --json` or the Python/TS SDK; our skills/plugins are installed from a repo; policies enforced with managed hooks and requirements.toml. Avoid building on the app-server until it is declared production-ready.
