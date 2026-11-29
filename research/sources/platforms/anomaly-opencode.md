# OpenCode V2 (client/server coding agent, SDK, plugins, policies, providers)

> **Source record**
> - **ID:** S-097
> - **Author / org:** Anomaly (GitHub org `anomalyco`; the project formerly lived at `sst/opencode`, which now resolves to `anomalyco/opencode`)
> - **Type:** platform/repository (open-source repo + official docs)
> - **Date:** unknown (living repo and docs; latest V2 release v2.4.2 on 26 Nov 2026, npm `@opencode/cli` 2.4.2 published 2026-11-26; V1 line `opencode-ai` 1.19.6 on 2026-11-17)
> - **URL:** https://github.com/anomalyco/opencode ; docs https://opencode.ai/docs/ (index https://opencode.ai/docs/llms.txt). Pages read: repo `README.md`, `LICENSE`; docs `build/` (intro), `build/plugins/server/`, `build/sdk/`, `api/` (first third of the reference), `cli/`, `cli/web/`, `providers/`, `policies/`, `enterprise/`, `migrate-v1/`; GitHub releases page; npm registry metadata.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: docs pages above read through a summarising fetch tool (HTML pages); agents, skills, permissions, ACP and Console (workspaces, SSO, SCIM) pages known only from the index; API reference read only for the first 100k of 349k characters.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (docs copyrighted; code is MIT)

## Summary
OpenCode is an MIT-licensed, provider-agnostic coding agent built as a **client/server** system: one OpenCode server (shared per user by default, or `opencode serve` on a remote host or in Docker) owns sessions, config, permissions and tool execution, and the TUI, desktop app, web UI and third-party clients connect to it over an OpenAPI-described HTTP API. V2 (published on npm as `@opencode/cli` since September 2026) adds an embeddable SDK (`@opencode/sdk`, in-process host) and network client (`@opencode/client`), a new server-plugin API that can register tools, agents, providers, skills, MCP servers and permission hooks, and a binary **policy** layer that admins can enforce through managed config. It is the most complete "thin layer over an open, multi-provider agent server" among the candidates; the main risk is churn (V1 plugins do not run in V2).

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 229.9k stars, 31.3k forks, 23,584 commits, 2.8k open issues and 1.3k open PRs; default branch `dev`. LICENSE: MIT (Copyright (c) 2025 opencode).
- Release cadence: v2.3.1 to v2.4.2 between 18 and 26 Nov 2026 (five releases in nine days). npm `@opencode/cli` (V2) created 2026-09-02 with 1,740 versions; V1 `opencode-ai` has 12,268 versions since 2025-05-31 and was still published on 2026-11-17.
- README: install via script, npm, Homebrew, Arch, mise, Nix; desktop app (beta) for macOS/Windows/Linux. Built-in agents: **build** (full access), **plan** (read-only, asks before bash), and a **general** subagent (`@general`). Projects using "opencode" in their name must state they are not affiliated.

### Architecture, headless and server modes
- By default the CLI discovers or starts **one shared background server per user account**; all local clients connect to it. `opencode --standalone` uses a private server; `opencode --server <url>` connects to a specific server.
- `opencode run "<prompt>"` is the non-interactive mode for scripts and CI.
- `opencode serve` runs the server in the foreground (`--hostname`, `--port`), suited to systemd or Docker; Docker image `ghcr.io/anomalyco/opencode`. Auth: Basic auth with user `opencode` and `OPENCODE_PASSWORD`; one-time pairing links (`opencode pair`, 5-minute expiry; browser sessions last 30 days); optional end-to-end-encrypted remote tunnel (`opencode pair --remote`). Listens on localhost by default.
- HTTP API (OpenAPI 3.1, 195 operations): list/create/fork sessions, prompt a session (returns when queued), list messages, wait for completion (experimental), session log streaming (experimental), permissions, forms, reverts, shell, compaction. Most routes take a `location` (project directory), so one server serves several projects.
- ACP support is listed in the CLI docs index (not read).

### SDK and plugins
- `@opencode/sdk` embeds the server **in memory** (no HTTP listener) via `OpenCode.create()`; exposes sessions, events (async iterable), worktrees and plugin registration. `@opencode/client` talks to a running server over the network. Cloudflare Durable Objects deployment is supported. Effect-based variants exist.
- **Server plugins** (`id` + `setup(ctx)`, listed under `plugins` in `opencode.json(c)` with options): hooks on prompt admission, model requests, HTTP traffic, retries, shell commands and tool execution; subscribe to the event stream; register tools (JSON Schema); gate actions with `ctx.permission.assert` and adjust allow/ask/deny decisions; add/edit/remove **agents**; add providers and models; register commands, **skills**, **MCP servers**, references, integrations, web-search providers, VCS providers and worktree strategies; plugin-scoped durable JSON storage. TUI, GUI and RPC plugin types also exist.
- **V1 plugins do not run in V2** and must be ported; a single package can ship both APIs.

### Policies and enterprise controls
- Policies: `action` + `resource` (wildcards) + `effect` allow/deny under `policies` in config. Managed sources (macOS managed preferences, system `opencode.json(c)`) outrank user/project config; a connected OpenCode Console workspace can also deliver policies. Denied providers disappear, denied tools fail with "Blocked by configuration policy", denied MCP servers, skills and plugins are not loaded. Policies only restrict; they don't sandbox plugin code.
- Enterprise page: block the free tier, require the organisation's Console workspace, allow only approved providers, restrict MCP servers and tools.
- OpenCode Console (hosted, per the index): workspaces, members, SSO, SCIM, budgets, usage export, and "harnesses" pages for using its model gateway from Claude Code, Codex, Pi and others.

### Model providers
- Catalog from models.dev; native runtime packages for OpenAI, Anthropic, Google, Google Vertex, Azure, Amazon Bedrock, OpenRouter, xAI, plus OpenAI-compatible and Anthropic-compatible variants; local Ollama, LM Studio and vLLM with auto-discovery; custom OpenAI-compatible gateways; GitHub Copilot and ChatGPT Plus/Pro sign-in; optional "OpenCode Go" subscription.

### Multi-user / session sharing
- One server can be shared: several clients (TUI, web, desktop, custom) connect to the same server and its session database; pairing links let other devices join. Fine-grained multi-user identity on a self-hosted server was not described in the pages read (single password/Basic auth); team identity (SSO/SCIM) is in the hosted Console.

## Key quotes
1. "By default, OpenCode discovers or starts one shared background server for your user account." (CLI intro)
2. "Connect to OpenCode with the same client used by the TUI and desktop app." (Build intro)
3. "The server part of a plugin runs in the OpenCode server." (Server plugins)
4. "Policies decide whether OpenCode may perform an action on a named resource." (Policies)
5. "V1 plugin implementations do not run in V2." (Migrate from V1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none) | New topic: OpenCode is not mentioned in our docs; ADR-0002's harness list ("Claude Agent SDK / Claude Code headless, Codex CLI, OpenHands, others") omits it | — new topic |

## Relevance to our framework
- **Company size:** all three. Solo founders run it locally with any model; startups and SMBs can run one `opencode serve` per team or per repo on a VM/container, with policies in managed config.
- **Build vs reuse:** lowest build of the open-source options for a *server-centric* factory. Roles become plugin-registered agents, skills become skills, policies become `policies` + permission hooks, orchestration calls the HTTP API or embeds `@opencode/sdk`. Chat adapters (Slack/Teams/Telegram) would be thin clients of the same server API.
- **License and neutrality:** MIT, broad provider support including local models and Bedrock/Vertex/Azure; best neutrality score with Pi and Goose.
- **Integration pattern:** ship our factory as an OpenCode V2 server plugin (npm package) plus config; run `opencode serve` (Docker) as the shared execution service; the CLI MVP is the stock OpenCode TUI pointed at that server (`opencode --server`). Pin versions: V2 is about three months old and its plugin API already broke compatibility with V1.
