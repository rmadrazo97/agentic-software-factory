# OpenClaw: self-hosted multi-channel agent gateway

> **Source record**
> - **ID:** S-117
> - **Author / org:** OpenClaw project (repo `openclaw/openclaw`)
> - **Type:** platform/repository (TypeScript, open source)
> - **Date:** living project; npm `openclaw` latest 2026.11.12 published 2026-11-29
> - **URL:** https://docs.openclaw.ai (index https://docs.openclaw.ai/llms.txt); also read: https://docs.openclaw.ai/concepts/agent-runtimes.md, https://docs.openclaw.ai/channels/msteams.md, https://docs.openclaw.ai/channels/channel-routing.md, https://docs.openclaw.ai/concepts/multi-user.md, https://github.com/openclaw/openclaw (repo page), npm registry metadata
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the four docs pages above read (first parts of long pages); repo page read through a summarizing fetch tool; Slack/Telegram channel pages, ACP, sandbox and security pages known only from the index.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (docs; code is MIT)

## Summary
OpenClaw is a very large MIT-licensed, self-hosted gateway that connects messaging channels (Slack, Microsoft Teams, Telegram, Discord, Google Chat, WhatsApp, Signal, iMessage, Matrix, Mattermost and more) to AI agent runtimes. It separates four layers: provider, model, **agent runtime** (its own runtime, the Codex app-server harness, a GitHub Copilot CLI harness, Claude CLI as a CLI backend, and Claude Code / Gemini CLI / OpenCode / Cursor / Droid through ACP) and channel. Routing rules map each inbound message to an agent and a session key (DMs collapse to a main session by default; groups, Slack/Discord threads and Telegram topics get their own keys). Teams approvals use Adaptive Cards; Telegram approvals use inline buttons. Its own docs say multi-user mode is for trusted operators only and is not a security boundary.

## Detailed notes

### Agent runtimes (concepts/agent-runtimes)
- Layers: provider (auth, model discovery), model, agent runtime (the loop that executes a turn), channel (where messages enter and leave).
- Embedded harnesses: built-in `openclaw`, plugin harnesses `codex` (official Codex app-server), `copilot` (GitHub Copilot CLI, opt-in). CLI backends: e.g. `claude-cli` executes an Anthropic model through Claude CLI.
- Claude Code, Gemini CLI, OpenCode, Cursor, Droid and similar external harnesses are reached via **ACP/acpx**. A native `/codex` chat command set binds, resumes, steers and stops Codex threads from chat.

### Channels and routing (channel-routing, msteams)
- Replies always route back to the originating channel; the model does not choose the channel. Routing picks one agent per message from bindings (exact peer match first, then broader rules).
- Session keys: DMs share the agent's main session by default (`session.dmScope` can make them per-peer or per-channel-peer); groups/channels isolated per channel; Slack/Discord threads append `:thread:`; Telegram forum topics append `:topic:`.
- Microsoft Teams: bundled plugin; Azure Bot registration, Teams app manifest, RSC and optional Graph permissions, certificate or managed-identity auth; text and DM attachments supported, channel/group file sending needs Graph; polls and approval prompts via Adaptive Cards; DMs default to pairing mode (unknown senders must be paired).
- Other channel docs (index): Telegram rich messages, inline buttons and exec approvals; Discord components and exec approvals; access groups (sender allowlists); bot-loop protection.

### Multi-user and security (concepts/multi-user, repo README summary)
- Multi-user mode adds session creator/owner/participants, presence and filters, but "everyone who can operate an agent can make it do anything that agent can do"; for isolation, use separate agents or separate gateway/host trust boundaries.
- README (via fetch summary): treat inbound messages as untrusted; unknown DM senders are paired by default; tools run on the host for the main session unless sandboxing is configured; read the security and sandboxing guides before exposing the gateway. Docs also cover cloud workers and sandbox configuration.

### Maturity
- About 395k stars and 83k forks on the repo page; MIT. npm shows 123 stable versions and near-daily releases in late November 2026 (calendar-style versions such as 2026.11.12).

## Key quotes
1. "Everyone who can operate an agent can make it do anything that agent can do." (multi-user, Trust boundary)
2. "Session ownership, visibility in the sidebar, and presence indicators are usability features, not security boundaries." (multi-user, Trust boundary)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: chat intake seam (Slack, Teams) with swappable harnesses (Claude Code, Codex, others) | One open-source gateway already implements Slack + Teams + Telegram channels and Codex/Claude/ACP runtimes | ✅ supports; shows the seam exists off the shelf |

## Relevance to our framework
- **Company size:** solo founders and small trusted teams (personal-assistant heritage, shared trust boundary). For SMBs it would need one gateway per trust boundary and careful sandboxing.
- **Build vs reuse:** potentially zero chat code for all three platforms, but adopting it means adopting a large, fast-moving, opinionated runtime (its own sessions, memory, skills marketplace) that overlaps with our orchestrator; using only its channel layer is not a documented mode in the pages read.
- **License / neutrality:** MIT; strongly multi-provider and multi-harness (Codex app-server, ACP agents, Copilot CLI).
- **Integration pattern to copy:** explicit provider/model/runtime/channel layering; deterministic routing bindings; session keys derived from channel + thread/topic; Adaptive Card / inline-button exec approvals; pairing for unknown DM senders. Risk: release velocity and scope make it a heavy dependency for a "thin" layer.
