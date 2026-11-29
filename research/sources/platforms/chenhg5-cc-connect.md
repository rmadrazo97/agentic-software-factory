# cc-connect: bridge local coding agents to chat apps

> **Source record**
> - **ID:** S-116
> - **Author / org:** chenhg5 (individual maintainer; community project with sponsors)
> - **Type:** platform/repository (Go, open source)
> - **Date:** npm package first published 2026-02-28; latest stable 1.5.4 on 2026-11-27
> - **URL:** https://github.com/chenhg5/cc-connect (README via raw.githubusercontent.com; repo page for stars); npm registry metadata for `cc-connect`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README read; docs/usage.md, INSTALL.md and platform setup guides not read. GitHub API blocked, so stars come from the rendered repo page.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (README; code is MIT)

## Summary
cc-connect is a popular MIT-licensed Go daemon that relays chat messages to coding-agent CLIs running on the user's own machine and streams replies back. It supports 10+ agents (Claude Code, Codex, Cursor Agent, Gemini CLI, OpenCode, Kimi CLI, Qoder, iFlow, GitHub Copilot, plus any Agent Client Protocol agent, which is how it reaches Devin) and 13 chat platforms (Slack, Telegram, Discord, Feishu/Lark, DingTalk, WeCom, LINE, Matrix, QQ, Weixin and others), mostly over outbound connections (Slack Socket Mode, Telegram long polling) so no public IP is needed. Chat slash commands switch model, permission mode, working directory and session. It does **not** support Microsoft Teams. It shows how little code a "chat to local CLI" bridge needs, but it is built around a single operator's machine, not a multi-tenant org service.

## Detailed notes
- **Architecture:** install and log in to the agent CLI first; run `cc-connect` (creates `~/.cc-connect/config.toml`, serves a web admin UI on port 9820); add platform bot tokens per project; messages are relayed to the local agent. Multi-project: one process, several projects each with its own agent and platform combo.
- **Platforms and transport:** Telegram long polling, Slack Socket Mode, Discord Gateway, Feishu/DingTalk/WPS/Weibo WebSocket; LINE needs a public webhook. Feature matrix: text and slash commands, markdown/cards, streaming/chunked replies, images and files, voice (STT/TTS, partly), DMs and groups on most platforms.
- **Agents:** native integrations for Claude Code, Codex (app-server), Cursor Agent, Gemini CLI, Qoder, OpenCode, iFlow, Kimi CLI, Pi, Copilot; ACP for any ACP-compatible agent (Devin listed via ACP); Goose and Aider planned.
- **Chat control:** `/new`, `/list`, `/switch`, `/current` sessions; `/model`, `/reasoning`, `/provider switch`; `/mode default` (ask for each tool) vs `/mode yolo` (auto-approve); `/dir` working-directory switching; `/memory` edits agent instruction files; `/cron add` natural-language scheduled tasks; multi-bot relay (several agents in one group chat).
- **Sessions:** auto-rotate to a fresh session after 30 minutes idle by default (`reset_on_idle_mins`) to avoid stale context.
- **Security/multi-user:** `admin_from` lists user IDs allowed to run privileged commands (`/dir`, `/shell`); optional `run_as_user` spawns the agent as a separate Unix user (Claude Code only) with a `cc-connect doctor user-isolation` preflight. No org SSO or per-user credential model; everything runs with the host's agent credentials.
- **Maturity:** about 16.5k stars, 1.8k forks; npm shows 59 published versions since 2026-02-28 and multiple releases per week in November 2026 (1.5.2 to 1.5.4, plus betas). CI, Go Report Card. Commercially sponsored mainly by model-API relay services.

## Key quotes
1. "Control your local AI agents from any chat app. Anywhere, anytime." (README tagline)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: chat (Slack/Teams) is an intake seam behind which any harness can sit | Open-source bridge already maps many chat platforms to many agent CLIs, but lacks Teams | ⚠️ partly: covers Slack and Telegram, not Teams |

## Relevance to our framework
- **Company size:** solo founders and very small teams (one machine, one operator, trusted chat members). Not suitable as-is for SMBs: no Teams, no org identity, shared host credentials.
- **Build vs reuse:** zero build for a personal "agent from my phone" setup; for our product, better used as a reference or as an optional solo-founder add-on than as our gateway.
- **License / neutrality:** MIT; strongly multi-agent and multi-provider (switch providers at runtime); ACP support makes it harness-neutral.
- **Integration pattern:** outbound-only connections (Socket Mode, long polling) so it runs behind NAT; slash-command control surface for model/mode/session; ACP as the uniform agent interface; idle-based session rotation.
