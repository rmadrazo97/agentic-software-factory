# Qwen Code (Apache-2.0 multi-protocol coding agent, forked from Gemini CLI)

> **Source record**
> - **ID:** S-100
> - **Author / org:** Qwen team, GitHub org `QwenLM`
> - **Type:** platform/repository (open-source repo)
> - **Date:** unknown (living repo; latest release v0.29.0 on 28 Nov 2026; npm `@qwen-code/qwen-code` 0.29.0 published 2026-11-28)
> - **URL:** https://github.com/QwenLM/qwen-code ; docs https://qwenlm.github.io/qwen-code-docs/. Read: repo `README.md` (full), `LICENSE` (header); GitHub repo and releases pages; npm registry metadata.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README only; the daemon guide, channels, hooks, model-provider and SDK pages it links were not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only

## Summary
Qwen Code began as a fork of Google's Gemini CLI v0.8.2 and stopped syncing upstream at v0.1; it is now an independent Apache-2.0 agent that speaks the OpenAI, Anthropic, Gemini and Qwen APIs (plus third-party and local models), with skills, subagents, hooks, MCP, LSP, experimental agent teams and dynamic workflows. Its distinguishing features for us are breadth of interfaces: headless `qwen -p`, SDKs in **TypeScript, Python and Java**, an experimental **daemon** (`qwen serve`, HTTP + SSE / ACP) that lets several clients share sessions, and built-in **chat channels** (Telegram, DingTalk, WeChat, WeCom, Feishu, QQ Bot, Email, GitHub). It shows the Apache-2.0 "fork and diverge" path works, but it is tuned for Qwen models and its chat channels skip Slack and Teams.

## Detailed notes

### Repository and maturity
- GitHub page (2026-11-29): about 31.0k stars, 3.6k forks, 13,118 commits. Licence Apache-2.0 (npm metadata has no licence field).
- Release train: stable, `-preview` and `-nightly` tags (v0.29.0 stable, preview and nightly all on 28 Nov), plus separate SDK (TypeScript v0.1.40) and desktop releases. A "Qwen Code 1.0 Preview" branch merges harness capabilities from Qoder (qoder.com).
- Acknowledgments: "originally based on Google Gemini CLI v0.8.2"; independent development since v0.1.

### Interfaces, headless and server modes
- Terminal, desktop app, web UI (`qwen serve --open`, experimental), editors (VS Code, Zed, JetBrains), chat channels (above).
- Headless: `qwen -p "…"` for scripts, CI/CD and batch jobs.
- SDKs: TypeScript, Python (`qwen_code_sdk.query`, drives the `qwen` executable), Java.
- **Daemon** (`qwen serve` / `qwen daemon start|status|logs|stop`): long-lived service with Web Shell and HTTP + SSE API (ACP), multiple workspaces, clients can reconnect to active sessions, so browser, editor, SDK and automation clients **share agent sessions**. Default `127.0.0.1:4170` with **no bearer auth** by default; set `QWEN_SERVER_TOKEN` and `--require-auth` on shared hosts.

### Extension model
- Auto-memory, skills and auto-skills (`/learn` distils docs or code into skills), subagents (foreground/background), hooks (before/after tool calls, session start/end, more), MCP, LSP (experimental), computer/browser use via MCP tools. Agent teams, "Agent Arena" and dynamic workflows are experimental or opt-in.

### Model providers
- OpenAI, Anthropic, Gemini and Qwen API protocols; any third-party provider or local model (Ollama, vLLM); switch at runtime. Qwen account subscription sign-in.

## Key quotes
1. "Supports OpenAI, Anthropic, Gemini, and Qwen APIs. Any third-party provider or local model (Ollama / vLLM). Switch at runtime." (README, Why Qwen Code?)
2. "This project was originally based on Google Gemini CLI v0.8.2." (README, Acknowledgments)
3. "By default, the daemon listens on loopback without bearer authentication" (README, Daemon Mode)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none) | New topic: Qwen Code is not mentioned in our docs | — new topic |

## Relevance to our framework
- **Company size:** startups and SMBs that want a single open tool covering CLI, web and chat; strongest where clients use Telegram or Chinese chat platforms; weaker for Slack/Teams-centred companies.
- **Build vs reuse:** low to medium. Skills, subagents, hooks and MCP cover roles, skills and policies; the daemon gives shared sessions without our own server; Slack/Teams adapters would still be ours (or another component's).
- **License and neutrality:** Apache-2.0; multi-protocol providers. Vendor tuning and roadmap lean towards Qwen models and the Qoder product line (1.0 Preview merge), a softer form of lock-in.
- **Integration pattern:** reference design rather than first choice: it proves the "one agent daemon, many thin clients (CLI, web, IDE, chat)" architecture we want for Interfaces 1 and 2+. If adopted, run `qwen serve --require-auth` per team and drive it from the SDK or ACP.
