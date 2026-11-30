# Claude Code Telegram Bot

> **Source record**
> - **ID:** S-118
> - **Author / org:** overwirehq (repo formerly reachable as RichardAtCT/claude-code-telegram; the README now points to overwirehq)
> - **Type:** platform/repository (Python, open source)
> - **Date:** latest release v1.8.0 dated "22 Sep" on the releases page (year not shown; presumably 2026, unverified)
> - **URL:** https://github.com/overwirehq/claude-code-telegram (README fetched via https://raw.githubusercontent.com/RichardAtCT/claude-code-telegram/main/README.md; repo and releases pages read)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README read in full; docs/ (setup, tools, configuration), SECURITY.md and code not read; release years not shown.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (README; code is MIT)

## Summary
A focused, MIT-licensed Python bot that gives a developer remote access to Claude Code from Telegram. It uses the Claude Agent SDK (CLI as fallback), keeps a session per user and project directory, streams tool activity at configurable verbosity, and can map each project to a Telegram forum topic. It adds the guardrails a personal bridge needs: user-ID allowlist, directory sandboxing, per-user cost caps, rate limiting, tool allow/deny lists and audit logging, plus webhook (GitHub HMAC) and cron triggers that push results to chats. It is Claude-only and single-operator by design, a useful reference for the Telegram UX rather than a cross-platform layer.

## Detailed notes
- **Setup:** Python 3.11+, Claude Code CLI, a BotFather token; install from a release tag with `uv tool install` or pip; minimal `.env`: bot token and username, `APPROVED_DIRECTORY`, `ALLOWED_USERS` (Telegram user IDs).
- **Modes:** Agentic (default; natural conversation; `/start`, `/new`, `/status`, `/verbose`, `/repo`) and Classic (13 terminal-like commands: `/cd`, `/ls`, `/git`, `/actions` with inline-keyboard quick actions, `/export`).
- **Progress UX:** "Working... (Ns)" with tool names and reasoning snippets; `/verbose 0|1|2`; persistent typing indicator.
- **Project threads mode:** strict routing of projects to Telegram topics, in the private bot chat or a group (`PROJECT_THREADS_MODE`), from a YAML project registry; requires enabling threaded mode in BotFather.
- **GitHub workflow:** relies on Claude Code using `gh` and `git` on the server (clone, branch, push, issues); `/repo` switches workspaces with session auto-resume.
- **Automation:** optional FastAPI webhook server (GitHub HMAC-SHA256, generic bearer token), cron scheduler, notification fan-out to chat IDs.
- **Security:** whitelist auth (optional token auth), directory isolation with path-traversal prevention, request and cost rate limits (`CLAUDE_MAX_COST_PER_USER`), input validation, audit logging, 16 configurable tools with allow/deny lists. SQLite persistence; usage and cost tracking; session export (Markdown/HTML/JSON).
- **Maturity:** about 2.8k stars and 425 forks; releases v1.5.0 (4 Mar), v1.6.0 (30 Mar), v1.6.1 and v1.7.0 (11 Sep), v1.8.0 (22 Sep); maintainers file, roadmap doc. Plugin system listed as planned.

## Key quotes
1. "A Telegram bot that gives you remote access to Claude Code." (README intro)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10) | — | new |

## Relevance to our framework
- **Company size:** solo founders (personal remote control of the agent from a phone).
- **Build vs reuse:** zero build for a solo founder on Claude Code; for our product, a pattern source only (Claude-only, Telegram-only).
- **License / neutrality:** MIT; tied to Claude Code / Claude Agent SDK, so not vendor-neutral.
- **Integration pattern to copy:** forum topic per project; verbosity levels for streamed tool activity; per-user cost caps and allowlist as minimum safety for a Telegram surface; webhook and cron triggers that post into chat.
