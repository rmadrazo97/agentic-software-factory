# goose and oi-kit (Agentic AI Foundation): extensions, recipes, headless, ACP server, custom distributions

> **Source record**
> - **ID:** S-098
> - **Author / org:** goose project, part of the Agentic AI Foundation (AAIF) at the Linux Foundation (GitHub org `aaif-goose`; originally created at Block)
> - **Type:** platform/repository (open-source repo + official docs)
> - **Date:** unknown (living repo and docs; latest release v1.61.1 on 26 Nov 2026)
> - **URL:** https://github.com/aaif-goose/goose ; docs https://goose-docs.ai/docs (index https://goose-docs.ai/llms.txt). Pages read: repo `README.md`, `CUSTOM_DISTROS.md`; docs `tutorials/headless-goose`, `guides/recipes/recipe-reference` (schema and extension sections), `guides/managing-tools/goose-permissions`, `guides/sessions/session-management` (searched), `getting-started/providers` (searched); GitHub repo and releases pages.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: pages above read; skills, ACP client guide, ACP extensions reference and oi-kit concept pages known only from the index. The Block origin is confirmed by the Linux Foundation press release of 9 Dec 2025 (https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation): AAIF was formed with founding contributions of Anthropic's MCP, Block's goose and OpenAI's AGENTS.md; the README itself does not mention Block.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (docs copyrighted; code Apache-2.0)

## Summary
The repository now ships two things: **oi-kit**, reusable Rust components for building agents (alpha; Python and Kotlin bindings for providers, streaming and compaction), and **goose**, a complete general-purpose agent (desktop app and CLI) built on it. goose is Apache-2.0, connects to "over 85 providers" or loads local models in-process, uses MCP for all tools ("extensions"), packages reusable workflows as YAML **recipes** with parameters, sub-recipes, structured output and retry checks, runs **headless** (`goose run`), and can be driven by other applications over the **Agent Client Protocol** (`goose acp` on stdio, `goose serve` over HTTP/WebSocket). Governance is foundation-based (AAIF / Linux Foundation), which is the strongest neutrality signal among the candidates. It is a general agent, not coding-specific, and has no documented multi-user server.

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 57.1k stars, 6.7k forks, 6,152 commits. Licence Apache-2.0. README links a Linux Foundation project-health badge and a `GOVERNANCE.md`.
- Releases: v1.60.0 (17 Nov) through v1.61.1 (26 Nov), five releases in ten days; a `stable` download channel for the CLI installer.

### Headless, server and embedding modes
- **Headless**: `goose run -t "<task>"` (or with a recipe) processes the instruction and exits; uses configured defaults instead of prompting, auto-summarises when context fills, and can run with `--no-session`. The tutorial shows GitHub Actions steps, server maintenance and multi-repo batch loops.
- **ACP**: `goose acp` starts goose as a subprocess that an application drives over the Agent Client Protocol (prompts in; streamed responses, tool activity and permission requests out). goose Desktop itself uses this path. `goose serve` exposes ACP over HTTP/WebSocket (example endpoint `http://localhost:3284/acp`, secret key via `GOOSE_SERVER__SECRET_KEY`).
- **oi-kit**: compose your own agent from a state machine, operations, tools, providers and context management; "your application owns the interface, policies, and storage"; supports resuming from saved state, server and WebAssembly hosts, in-process local models. Alpha.

### Extension model
- **Extensions** = MCP servers (built-in, stdio, HTTP). **Skills** (reusable instructions) are documented. **Recipes** (YAML/JSON): required `title`, `description`, `instructions` and/or `prompt` (prompt required in headless mode); optional `extensions`, `parameters`, `response` (JSON schema for structured output), `retry` (success checks), `settings` (provider/model), `sub_recipes`, `activities`. Recipes load from the current directory, `GOOSE_RECIPE_PATH`, or a GitHub repo (`GOOSE_RECIPE_GITHUB_REPO`). Recipes with sub-recipes get the "summon" extension so the model can delegate to them (subagents, parallel execution).
- **Custom distributions** (`CUSTOM_DISTROS.md`): a documented path to fork and white-label goose: preconfigured providers and managed keys (`config.yaml`, `init-config.yaml`), bundled MCP extensions, custom system prompts, branding, new UIs over `goose serve`. It recommends keeping customisations in config, separate extension repos and recipes to limit fork drift. Telemetry via PostHog can be disabled (`GOOSE_DISABLE_TELEMETRY=1`).
- **Permissions**: modes Completely Autonomous (**the default**), Manual Approval, Smart Approval (risk-based), plus per-tool permissions.

### Model providers
- "Over 85 providers", including Anthropic, OpenAI, Gemini, OpenRouter and Amazon Bedrock; declarative custom providers; local models loaded in-process (no Ollama needed). Credentials can come from a refreshable command.

### Multi-user / session sharing
- Sessions are stored locally (SQLite under `~/.local/share/goose/sessions/`); they can be exported/imported as JSON for sharing or migration, and recipes can be shared by URL or a GitHub repo. No shared multi-user server or team identity was described in the pages read.

## Key quotes
1. "goose is part of the Agentic AI Foundation (AAIF) at the Linux Foundation." (README)
2. "Your application owns the interface, policies, and storage." (README, Build with oi-kit)
3. "goose supplies the agent, model connections, tools, and saved conversations; your app owns the interface and workflow." (README, Build an app over ACP)
4. "Recipes are reusable goose configurations that package up instructions and settings so the setup can be easily shared and launched by others." (Recipe reference)
5. "`Autonomous Mode` is applied by default." (Permissions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none) | New topic: goose is not mentioned in our docs | — new topic |

## Relevance to our framework
- **Company size:** solo founders and small startups (desktop app and recipes are approachable for non-engineers); SMBs would need our own multi-user layer.
- **Build vs reuse:** medium. Skills, MCP tools and recipes (≈ our workflows, with parameters, sub-recipes and structured output) need no code; roles map loosely to recipes/sub-recipes rather than first-class agents; policy enforcement is weaker (permission modes, no documented hook system or managed policy layer in the pages read), so policies would live in our MCP servers or a custom distribution.
- **License and neutrality:** Apache-2.0, Linux Foundation governance, 85+ providers and in-process local models: the most vendor-neutral option.
- **Integration pattern:** distribute our factory as recipes + MCP extensions (config-only "custom distribution"); our orchestrator runs `goose run --recipe …` headless, or drives `goose acp` / `goose serve` as the agent backend of our own CLI and chat adapters. ACP is shared with other agents, which keeps the client side harness-neutral.
