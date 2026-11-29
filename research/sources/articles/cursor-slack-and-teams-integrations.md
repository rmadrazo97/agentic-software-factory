# Cursor: Slack and Microsoft Teams integrations for Cloud Agents

> **Source record**
> - **ID:** S-109
> - **Author / org:** Cursor (Anysphere, Inc.)
> - **Type:** article (product docs)
> - **Date:** unknown (docs undated)
> - **URL:** https://cursor.com/docs/integrations/slack (Markdown: https://cursor.com/docs/integrations/slack.md); also read: https://cursor.com/docs/integrations/microsoft-teams.md
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both pages)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Cursor exposes its Cloud Agents in both Slack and Microsoft Teams through an `@Cursor` mention. The Slack integration is the most fully featured chat front end documented among the products reviewed: inline options (`repo=`, `env=`, `branch=`, `model=`, `autopr=`, `worker=`, `pool=`, `channel=`), keyword routing rules, per-channel default repositories and self-hosted worker pools, emoji status reactions, a context menu for follow-up/switch-repo/delete, and "Open in Cursor" handoff. Agents started from chat run under a **team-owned service account** so teammates can co-steer, while each message is attributed (MCP connections, approvals, PR authorship, billing) to the person who sent it. The Teams integration mirrors the core flow with Adaptive Cards and fewer options.

## Detailed notes

### Slack: setup
- Connect from the Cursor dashboard, install the Slack app, then connect a repo provider and default repo, enable usage-based pricing, confirm privacy settings.

### Slack: usage
- `@Cursor <prompt>` starts a Cloud Agent; in a thread with an existing agent it adds a follow-up. `@Cursor agent <prompt>` forces a new agent. `@Cursor list my agents`, `@Cursor settings`, `@Cursor pool ...`, `@Cursor help`.
- Options can be natural language ("with opus", "in acme/backend") or inline `key=value`; options inside code blocks are ignored. `env` beats `repo`; inline beats settings defaults.
- The agent reads the **entire thread** for context when invoked.
- **Repository selection order:** message content, recent agent activity, routing rules (keyword to repo or multi-repo environment), channel default, default repo.
- **Reply mode** (admin setting): "Follow threads" (default; plain replies can steer) or "Mentions only".
- **DMs:** each top-level DM starts a new agent in its own thread; replies follow up without a mention.
- **Status and handoff:** a short plan before code changes for bug fixes; a status line under the thread ("Cursor is reading code..."); "Open in Cursor" button at start; completion notification with "View PR in GitHub". Context menu: Add follow-up, Switch repository (starts a new agent; old branch/PR stay), Delete, View request ID, Give feedback.
- **Multiplayer identity:** team-owned service account by default, so no individual's secrets/tokens enter the VM; each follow-up uses the sender's MCP connections, approvals, PR/commit credit and billing. "Team follow-ups" setting controls who may steer. Falls back to the starter's identity for personal machines/environments or unlinked GitHub Apps.
- **Self-hosted routing:** `worker=` (a named personal machine) or `pool=` (Enterprise Team Pools); team and channel default pools.
- **Slack scopes requested:** app_mentions:read, channels/groups/im/mpim history and read, chat:write, files:read/write, reactions:read/write (⏳/✅/❌ status), team:read, users:read, channels:join, im:write.

### Microsoft Teams
- Install from the Microsoft Marketplace listing; each person links their Teams account to a Cursor account via a **Link Account** card in a 1:1 chat.
- Same `@Cursor` prompt and options (`repo`, `env`, `branch`, `model`); reads relevant thread or chat context.
- Launch card shows repo, model, branch with **Open in Web**, **Open in Desktop**, **Switch repository**; completion card with PR link. Card actions: Add follow-up, Switch repository, Delete, Open in Web/Desktop, Update settings, Give feedback.
- Same service-account-plus-per-message-attribution model. Works in personal chats, team channels and group chats.
- RSC/permissions: identity, messageTeamMembers, ChannelMessage.Read.Group, ChatMessage.Read.Chat, ChannelSettings.Read.Group, TeamSettings.Read.Group.
- Fewer features than Slack (no routing rules, pools or reply-mode settings documented on the Teams page).

## Key quotes
1. "Every message in the thread counts as the work of the person who sent it, not the person who started the thread." (Slack, Following up on a teammate's agent)
2. "Cloud Agents read the entire thread for context when invoked" (Slack, Using thread context)
3. "The Cursor app supports personal chats, team channels, and group chats in Microsoft Teams." (Teams, Permissions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-038 (Cursor Cloud Agents) says agents can be started from Slack and Teams | Both integrations documented in detail | ✅ confirmed |
| New topic (Q10) otherwise | — | new |

## Relevance to our framework
- **Company size:** startups and SMBs already paying for Cursor Teams/Enterprise; pools and routing rules matter most at SMB scale.
- **Build vs reuse:** zero build for Cursor customers, but it fronts Cursor's agent only; not reusable for our orchestrator.
- **License / neutrality:** proprietary; multi-model inside Cursor (model picker), but harness and sandbox are Cursor's; self-hosted workers keep execution on client machines.
- **Integration pattern to copy (strongest reference design):** inline `key=value` options plus natural-language parsing; repo routing order (message, recent, keyword rules, channel default, global default); per-channel defaults set from chat; status via emoji reactions; "Open in IDE/Web" handoff buttons; service-account execution with per-message human attribution for billing and approvals.
