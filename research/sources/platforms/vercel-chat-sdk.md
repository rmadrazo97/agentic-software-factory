# Chat SDK (Vercel): one bot codebase for Slack, Teams, Telegram and more

> **Source record**
> - **ID:** S-115
> - **Author / org:** Vercel (open source, repo `vercel/chat`)
> - **Type:** platform/repository (TypeScript SDK)
> - **Date:** launched publicly in a Vercel blog post on 2026-03-19 (public beta at the time); npm `chat` 4.0.0 on 2026-01-02, latest 4.45.0 on 2026-11-13
> - **URL:** https://chat-sdk.dev/docs (Markdown via `.md`); also read: https://chat-sdk.dev/llms.txt, https://chat-sdk.dev/docs/platform-adapters.md, https://chat-sdk.dev/docs/approvals.md, https://chat-sdk.dev/docs/state-adapters.md, https://chat-sdk.dev/docs/streaming.md (relevant parts), https://chat-sdk.dev/adapters/official/teams.md (relevant parts), https://github.com/vercel/chat (repo page), https://vercel.com/blog/chat-sdk-brings-agents-to-your-users, npm registry metadata
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: pages above read; blog and repo page read through a summarizing fetch tool; per-platform pages for Slack and Telegram, cards, actions, concurrency and Vercel Connect pages known from the index only.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (docs; the code is MIT)

## Summary
Chat SDK is an MIT-licensed TypeScript library that lets one bot codebase run on Slack, Microsoft Teams, Google Chat, Discord, Telegram, WhatsApp, GitHub, GitLab, Linear and more through per-platform adapters, plus a pluggable state layer (Redis, ioredis, PostgreSQL, memory; community MySQL and Cloudflare Durable Objects). It normalizes events (mentions, thread messages, reactions, button actions, slash commands, modals), renders JSX cards natively per platform (Block Kit, Adaptive Cards, Telegram keyboards), streams LLM output using native streaming where available (Slack, Teams DMs, Telegram drafts) and post-and-edit elsewhere, and offers a durable `requestApproval` card that pauses a workflow until someone clicks Approve/Deny. It is the closest existing match to our "thin chat layer": the coding agent stays behind our orchestrator, and Chat SDK is only the transport.

## Detailed notes

### Core model (docs intro, platform adapters)
- Three concepts: `Chat` (coordinates adapters and routes events to handlers), **adapters** (verify webhook signatures, parse payloads to a normalized `Message`, convert replies from markdown/AST/cards to native format), **state** (thread subscriptions, distributed locks, caches).
- Handlers such as `bot.onNewMention(thread => ...)`, `thread.subscribe()` for multi-turn, `onSubscribedMessage`. Register several adapters on one `Chat` and the same handlers fire on all; each adapter gets a webhook route at `bot.webhooks.<name>`.
- Credentials read from env vars (e.g. `SLACK_BOT_TOKEN`, `TEAMS_APP_ID`). Optional **Vercel Connect** supplies short-lived tokens and OIDC-verified webhooks; not required.
- Official adapters can be subclassed (protected hooks, not yet stable). Adapter tiers: official (Vercel-maintained), vendor-official, community (e.g. Mattermost, Webex, Zoom Team Chat, Rocket.Chat, Signal, LINE, Matrix via Beeper). A Web adapter speaks the AI SDK UI and AG-UI stream protocols, so the same bot can also serve a browser chat.

### Agent-relevant features
- **Streaming** (streaming page): any `AsyncIterable<string>` can be posted. Slack uses its native `chatStream`; Teams uses the Teams SDK's native `stream.emit()` in DMs and buffers in group chats; Telegram posts then edits (~1 edit/s) or, with `nativeStreaming: true`, uses `sendRichMessageDraft` in private chats; Google Chat and Discord post and edit. Rich `StreamChunk` task/plan progress objects on Slack native streams, Linear agent sessions and Web. A native Slack stop button can abort the stream.
- **Approvals** (approvals page): `requestApproval(thread, {title, fields, timeout, approvers})` from `chat/workflow` posts an Approve/Deny card and suspends a Workflow SDK workflow until a click or timeout; survives deploys and restarts; `approvers` restricts who may decide. Requires the optional `workflow` peer dependency.
- **Concurrency/state:** per-thread (per-channel for Telegram and WhatsApp) locks; strategies drop (default), queue, debounce, burst, concurrent.
- Also: modals, slash commands, ephemeral messages, DMs, file uploads, history, AI SDK tools letting an agent post/react with write approval by default.

### Teams adapter specifics
- Depends on Microsoft Teams SDK v2 packages (`@microsoft/teams.apps`, `.api`, `.cards`, `.graph`). Setup via the Teams CLI (`teams app create --endpoint ...`); supports client secret, federated/managed identity or a custom token function; sovereign clouds via `TEAMS_API_URL`. Teams delivers file attachments to bots only in 1:1 chats. DM history needs `Chat.Read.All`.

### Maturity
- GitHub `vercel/chat`: about 2.5k stars, 363 forks, MIT, ~1,085 commits. npm: `chat` and all `@chat-adapter/*` packages released in lockstep, latest 4.45.0 (2026-11-13); releases roughly every 1 to 2 weeks in autumn 2026. Backed by Vercel. Ships an agent skill (`npx skills add vercel/chat`).

## Key quotes
1. "Chat SDK is a TypeScript library for building chat bots that run on multiple platforms from one codebase." (docs intro)
2. "Instead of asking people to come to agents, we needed to deliver agents to the places they were already working." (launch blog, 2026-03-19)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002 / docs/01-vision.md: chat (Slack/Teams) is an intake-side adapter seam | An off-the-shelf, MIT library already implements that seam for Slack, Teams, Telegram and 15+ more platforms | ✅ supports; the seam can be mostly reused rather than built |

## Relevance to our framework
- **Company size:** all three: solo founders (Telegram/Slack), startups (Slack), SMBs (Teams); one codebase covers them.
- **Build vs reuse:** reuse transport, rendering, streaming, approvals and state; we build only a small gateway service (TypeScript) that maps `onNewMention` to "create factory run", `onSubscribedMessage` to "steer run", streams run events back, and uses `requestApproval` for gates. Estimated to be the thinnest credible option for Slack + Teams + Telegram from our own codebase.
- **License / neutrality:** MIT; model- and agent-agnostic; runs on any Node host (Vercel Connect and Workflow SDK are optional conveniences, the durable approvals feature does depend on Workflow SDK). Risk: young (v4 since Jan 2026), Vercel-driven roadmap, protected adapter hooks unstable.
- **Integration pattern:** `Chat` with slack + teams + telegram adapters and Postgres/Redis state; thread = factory run; native streaming of run progress; approval cards for merge/deploy gates; deep links to the CLI/web for handoff.
