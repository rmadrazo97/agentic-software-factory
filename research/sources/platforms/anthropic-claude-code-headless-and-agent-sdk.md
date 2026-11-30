# Claude Code and the Claude Agent SDK (headless mode, extension points, licensing, providers)

> **Source record**
> - **ID:** S-095
> - **Author / org:** Anthropic
> - **Type:** platform/repository (product repo + official docs)
> - **Date:** unknown (living docs and repo; latest npm release `@anthropic-ai/claude-code` 2.1.332 and `@anthropic-ai/claude-agent-sdk` 0.3.332, both published 2026-11-24)
> - **URL:** https://github.com/anthropics/claude-code ; docs https://code.claude.com/docs/en/overview (index https://code.claude.com/docs/llms.txt). Pages read: `headless.md`, `agent-sdk/overview.md`, `features-overview.md`, `agent-teams.md` (intro only), `llm-gateway.md`, `llm-gateway-protocol.md` (searched); repo `README.md` and `LICENSE.md`; `anthropics/claude-agent-sdk-python` and `anthropics/claude-agent-sdk-typescript` LICENSE files; npm and PyPI registry metadata.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the pages above read in full or in the relevant sections; plugin, hooks, managed-settings and Bedrock/Vertex/Foundry setup pages known only from the docs index. GitHub API was blocked here; stars/forks read from the rendered GitHub page.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs; repo is "All rights reserved")

## Summary
Claude Code is Anthropic's terminal coding agent; the **Claude Agent SDK** (Python, TypeScript) exposes the same agent loop, tools, context management, hooks, subagents, MCP, permissions, sessions, skills and plugins as a library that runs the Claude Code binary. It has the richest set of official extension points of the candidates (CLAUDE.md, output styles, skills, subagents, hooks, MCP, plugins/marketplaces, managed settings, mods) and a well-documented headless mode (`claude -p`, `--bare`, JSON/stream-JSON output). But it is **not open source**: the repository and the SDK are governed by Anthropic's Commercial Terms, so it cannot be forked, and the docs say Anthropic does not support routing Claude Code to **non-Claude models**. It is the strongest "extend without forking" option, and the weakest on vendor neutrality.

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 157k stars, 25.1k forks, 5k+ open issues, 629 open PRs. The repo holds plugins, examples, scripts, CHANGELOG and docs; no core source directory is visible.
- `LICENSE.md` in full: "© Anthropic PBC. All rights reserved. Use is subject to Anthropic's Commercial Terms of Service." npm license field: "SEE LICENSE IN README.md".
- npm `@anthropic-ai/claude-code`: 570 versions since 2025-02-24; latest 2.1.332 on 2026-11-24 (near-daily cadence). README marks npm install as deprecated in favour of native installers (curl script, Homebrew, WinGet).
- Agent SDK: npm `@anthropic-ai/claude-agent-sdk` (352 versions since 2025-09-27; 0.3.332 on 2026-11-24); PyPI `claude-agent-sdk` 0.2.189 (2026-11-25). The Python SDK repo's LICENSE file is **MIT**, the TypeScript SDK repo's is "All rights reserved"; the SDK overview page says use of the Agent SDK is governed by the Commercial Terms "except to the extent a specific component or dependency is covered by a different license".
- README: Claude Code collects usage data, conversation data and `/bug` feedback (see data-usage policy).

### Extension model (features-overview page)
- Extension points: **CLAUDE.md** (always-on context), **output styles** (role/tone for a session), **skills** (markdown knowledge/workflows, invocable as `/name` or auto-loaded), **code intelligence** (LSP), **MCP**, **subagents** (isolated context), **dynamic workflows** (script that runs many subagents), **cross-session messaging**, **hooks** (script, HTTP request, MCP tool call, prompt or subagent run on lifecycle events), **artifacts**, and **plugins + marketplaces** as the packaging layer (bundle skills, hooks, subagents, MCP servers; namespaced as `/plugin:skill`).
- Precedence: managed > user > project for skills; managed > CLI flag > project > user > plugin for subagents, i.e. an organisation can enforce definitions.
- The docs index also lists managed settings (server-delivered), managed MCP allow/deny lists, org plugin management, plugin dependencies, plugin evals (`claude plugin eval`, gate CI on score), and "mods" (panes, commands, tool-call rules).
- **Agent teams** (one lead session coordinating teammate sessions with a shared task list and messaging) are **experimental and disabled by default** (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`), with known limitations on resumption, task coordination and shutdown.

### Headless / server / SDK mode (headless page, SDK overview)
- `claude -p "<prompt>"` runs non-interactively; exit code 0/non-zero for CI branching; `--output-format json|stream-json`, `--allowedTools`, `--continue`/resume, system-prompt overrides.
- `--bare` skips auto-discovery of hooks, skills, commands, subagents, plugins, MCP servers, memory and CLAUDE.md for fast, reproducible runs; context is then passed explicitly with `--settings`, `--mcp-config`, `--agents`, `--plugin-dir`/`--plugin-url`, `--append-system-prompt(-file)`. Bare mode never reads OAuth/keychain credentials; it needs `ANTHROPIC_API_KEY` or a cloud-provider config.
- Security note in the docs: without `--bare`, a `-p` run executes the project's `.claude/settings.json` hooks and `.mcp.json` servers even in an untrusted folder, with no trust dialog.
- Other languages: run the CLI as a subprocess with `-p --output-format json`.
- SDK comparison table distinguishes: Agent SDK (embed in your process), CLI, Client SDK (raw API), and **Managed Agents** (Anthropic-hosted harness, optional self-hosted sandbox).
- GitHub Actions integration is documented (also via Bedrock, Google Cloud Agent Platform, Microsoft Foundry).

### Model providers
- Claude models via the Anthropic API, Amazon Bedrock, Google Cloud's Agent Platform (formerly Vertex AI), Microsoft Foundry, and through LLM gateways (Anthropic's self-hosted "Claude apps gateway" or third-party gateways that expose a supported API format).
- The gateway page states that Anthropic "doesn't support routing Claude Code to non-Claude models through any gateway". Third-party gateways are not endorsed or audited.
- SDK licensing note: third-party products may not offer claude.ai login or subscription rate limits unless approved; they must use API-key authentication. Branding: a product built on the SDK must not call itself "Claude Code".

### Multi-user / session sharing
- Locally, sessions are per user/machine; sharing exists through Anthropic's hosted surfaces (cloud sessions, Remote Control, shared session links, Projects, scheduled tasks, Slack via "Claude Tag"), per the docs index. These are Anthropic-hosted, plan-dependent features, not something the CLI offers self-hosted.
- SDK sessions can be resumed or forked by ID; storage is local to the host running the SDK.

## Key quotes
1. "Build production AI agents with Claude Code as a library" (Agent SDK overview, subtitle)
2. "A library that runs the Claude Code binary, with Claude Code's capabilities, such as built-in tools, permissions, sessions, and hooks." (Agent SDK overview, comparison table)
3. "doesn't support routing Claude Code to non-Claude models through any gateway" (Other LLM gateways page)
4. "Use of the Claude Agent SDK is governed by Anthropic's Commercial Terms of Service, including when you use it to power products and services that you make available to your own customers" (Agent SDK overview, License and terms)
5. "© Anthropic PBC. All rights reserved." (repo `LICENSE.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002 lists "Claude Agent SDK / Claude Code headless" as an implementation of the *agent harness* seam | Headless mode and SDK exist and are well documented, but the harness only runs Claude models (Anthropic, Bedrock, Google Cloud, Foundry). Choosing it as the harness also fixes the model vendor for that run | ⚠️ confirmed as a harness, but it couples the harness seam to the model-gateway seam |
| F-001 D3: adopt an existing harness and own the control plane | Consistent: plugins, skills, hooks, subagents and managed settings let a thin layer add roles and policies without forking (forking is not possible anyway: proprietary licence) | ✅ consistent |

## Relevance to our framework
- **Company size:** fits all three sizes where the client already pays for Claude (API, Bedrock, Vertex or Foundry); best for startups and SMBs that want managed settings and org plugin control.
- **Build vs reuse:** minimal build. Our roles map to subagents, our skills to skills, our policies to hooks + managed settings + permission rules, packaged as one plugin in our own marketplace. Orchestration can use `claude -p` / Agent SDK from our control plane. Almost nothing to write besides the plugin and an adapter.
- **License and neutrality:** proprietary (Commercial Terms), not forkable; Claude-only models. Fails the vendor-neutral constraint as the *only* harness; acceptable as **one adapter** behind the harness seam.
- **Integration pattern:** ship the factory as a Claude Code plugin (skills, subagents, hooks, MCP servers) distributed via a private marketplace; drive headless runs with `claude --bare -p --plugin-dir … --output-format stream-json` or the Agent SDK from our orchestrator; keep skills in a harness-neutral format (ADR-0002) so the same content can feed another harness. Multi-user sharing must come from our layer (or Anthropic's hosted features), not from the CLI.
