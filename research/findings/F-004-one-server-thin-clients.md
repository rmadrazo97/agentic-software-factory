# F-004: One execution server, thin clients — the CLI and every chat app talk to the same shared service

> **Finding** · **ID:** F-004 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q10: How do employees interact with the factory at each company size, CLI first and then Slack, Teams and Telegram, keeping our layer thin?
> **Sources:** S-095 to S-102, S-107 to S-124 (Q10 batch) · **Ideas:** I-013 to I-017 · **Feeds:** Phase 2, Phase 5, [ADR-0003 (proposed)](../../docs/adr/0003-doors-not-a-harness.md)

## Conclusion
Don't build an interface; build **one shared execution server** and let every interface be a thin client of it. The best fit today is **OpenCode** (MIT, works with many model providers, client/server by design): our factory becomes **one server plugin, configuration and skill packs**, and the CLI MVP is OpenCode's own client. Chat apps are added through **one small gateway built on Vercel's Chat SDK** (one codebase for Slack, Teams and Telegram), where **a chat thread is a factory run**. The pieces we must build ourselves are small: the plugin, the gateway, and an **identity link** (chat user → factory user → git identity). Everything else is reused. Claude Code and Codex remain **adapters** for clients committed to those vendors, not the base.

> **Revised 2026-11-29 after your direction ("a door to the system, not a harness").** The factory is a headless service; people use their **own** agents and reach it through three doors: a CLI (experienced engineers, from Claude Code, Codex, Cursor…), a remote MCP server (everyone else, from Claude, ChatGPT, Cursor…), and the chat gateway. OpenCode and the other harnesses below are **no longer the interface**; they are candidate **headless runners** for the autonomous lanes. See [ADR-0003](../../docs/adr/0003-doors-not-a-harness.md) and [I-018](../ideas/I-018-doors-not-a-harness.md).
>
> **Others do this already:** Warp's Factory MCP lets a local coding agent send work to a factory, take it over locally and hand it back [S-044]; Devin's MCP manages sessions, playbooks and knowledge from other tools [S-039]; Conductor and Vibe Kanban expose themselves as MCP servers for other agents [S-091, S-086]; 8090 exposes its knowledge base and automations through MCP [S-035]; Spotify's Honk is exposed through MCP [S-025]; Imprint found MCP-by-default important for non-engineers [S-076]. Codex removed its own MCP-server mode and stays an MCP client [S-096], so vendors are clients and the door is ours to provide.

## Harness options (now: candidate headless runners for the autonomous lanes)

| Option | License | Model providers | Shared server / multi-user | Fit |
|---|---|---|---|---|
| **OpenCode** [S-097] | MIT | Many | Yes: `opencode serve`, HTTP API, SDK; server plugins add agents, skills, tools and permission hooks; admin policies | **Default base.** Risk: V2 is young and V1 plugins don't run in V2, so pin versions |
| Claude Code + Agent SDK [S-095] | Proprietary | Claude only | Strong headless mode, plugins, skills, hooks, subagents | Richest extension points, but fails vendor neutrality and can't be forked. **Adapter** |
| Codex CLI [S-096] | Apache-2.0 | OpenAI Responses API only | `codex exec`, SDKs; app-server "not supported for production" | No outside contributions, so a fork would be ours alone. **Adapter** |
| Goose [S-098] | Apache-2.0, Linux Foundation | 85+ | Recipes, ACP server mode | Neutral governance, but weak policy controls and autonomous by default. **Fallback** |
| Pi [S-099] | MIT | Many (via `pi-ai`) | Library-like: extensions, SDK, RPC | We'd build permissions and subagents. **Fallback / library** |
| Qwen Code [S-100] | Apache-2.0 | Leans to Qwen | Daemon with shared sessions and built-in chat channels | **Reference design** |
| Gemini CLI [S-101] | Apache-2.0 | Gemini only | Now aimed at enterprise Code Assist | Don't use |

An independent study of 52,000 runs found that the best harness depends on the model, with OpenCode ranking first across models (Claude Code and Goose weren't tested) [S-102]. JetBrains' 2026 surveys show terminal agents leading (Claude Code ~39%, Codex 16%, OpenCode 7%) with shares moving fast [S-124]. Both are reasons not to marry one harness, and to benchmark model–harness pairs.

**Portable content:** write skills in the **Agent Skills `SKILL.md` format**, which Claude Code, Codex, Pi, OpenCode and Goose all read [S-095–S-099]. This is the "smallest standardized neutral surface" the reframed Q10 asked for, together with AGENTS.md, MCP, git and OpenTelemetry.

## Chat surfaces

**One pattern across products.** Claude Tag, Codex/ChatGPT, Cursor, Factory and Copilot converge on the same model [S-107–S-111]: a mention starts a run; the thread holds the session and anyone in it can steer; a progress message is edited in place; buttons approve gates; a link hands off to the CLI, IDE or PR. Channels run under a service account with each message credited to its sender, while DMs run as the user [S-109, S-107]. Repository permissions decide who may trigger work [S-111].

**One gateway, three platforms.** Vercel's Chat SDK (MIT, TypeScript) runs one bot codebase on Slack, Teams, Telegram and more, with streaming, approval buttons and a pluggable state store [S-115]. It's the thinnest option. Its risks: it's young, Vercel steers its roadmap, and durable approvals need Vercel's Workflow SDK.

**Platform costs differ.**
- **Slack:** the reference experience.
- **Teams:** the expensive one. Each client needs an Entra app, a bot registration and tenant admin consent, and features are weaker: no thread history for Factory's agent, files only in 1:1 chats, buffered streaming in groups [S-110, S-113]. Microsoft's own Agents SDK reaches all three platforms but is Azure-centric [S-112].
- **Telegram:** the simplest, with long polling, buttons and a topic per task [S-114]. A good fit for solo founders on their phones [S-118].

**Bridges are not a base.** cc-connect and OpenClaw connect chat apps to many agent CLIs, but they run on one operator's machine. OpenClaw's own docs say its multi-user mode is not a security boundary [S-116, S-117]. At most, they're an optional lane for solo clients.

## Identity and governance
- **Act as the person who asked.** Each person links their chat account to a factory user and a git identity, as PagerDuty does for Slack. Unlinked users can only file requests [S-120]. Codex runs coding tasks as the requester even when the bot is a shared account [S-121].
- **Our layer only narrows permissions.** Repository access stays in git, roles are deny-wins, and channel membership is not access control, because DMs bypass it [S-121].
- **Chat renders; the orchestrator enforces.** GitHub's Hubot put the guards in the bot (CI green, environment locks, explicit override) and kept the audit trail in deploy records, not chat history [S-119].
- **Review happens on the PR and a preview, not in chat.** Kapwing's non-engineers never touched a terminal: Slack mentions, a web task view and deploy-by-comment [S-122].

## Interfaces by company size

| | Solo founders (1–5) | Startups (5–30) | SMBs (50–150) |
|---|---|---|---|
| **Main interface** | CLI (OpenCode client) | CLI for builders, Slack for everyone | CLI for builders; Slack or Teams for everyone |
| **Chat** | Optional Telegram for the phone | Slack: requests, status, approvals, digest | Slack or Teams, plus per-channel scoping |
| **Control surface** | The repo plus a daily digest [S-123] | Tracker plus "Needs you" digest (F-003) | Tracker, digest, dashboards |
| **Governance** | Owner approves everything | Identity link, contributor tiers | Roles, identity-provider groups, per-user and shared budgets, audit |

## Implications for the framework
1. **ADR-0003 (revised): doors, not a harness.** CLI, MCP and chat are thin clients of one API; harnesses are pluggable runners for the autonomous lanes.
2. **The factory is packaged as a plugin + config + skills**, not a platform. This answers the advisor review's warning that the Core was turning into a platform (Q11).
3. **One chat gateway** on Chat SDK, with "thread = run" and approvals mapped to F-003's risk tiers.
4. **Build only three things:** the server plugin, the gateway, the identity link.
5. **Price Teams setup separately**, since it carries per-client registration work.

## Open questions
- How stable is OpenCode V2's plugin API over 12 months? Track releases before committing.
- Does a self-hosted alternative to Vercel's Workflow SDK give durable approvals (needed for Line B)?
- How do Line B clients with strict data rules host the gateway?

## Changelog
- 2026-11-29: created from the Q10 research batch.
