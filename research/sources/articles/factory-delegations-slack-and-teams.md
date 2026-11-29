# Factory Delegations: Slack and Microsoft Teams

> **Source record**
> - **ID:** S-110
> - **Author / org:** Factory (Factory AI)
> - **Type:** article (product docs)
> - **Date:** unknown (docs undated)
> - **URL:** https://docs.factory.com/delegations/index (Markdown: append `.md`); also read: https://docs.factory.com/delegations/slack.md, https://docs.factory.com/delegations/microsoft-teams.md; index https://docs.factory.ai/llms.txt
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the three pages read (Teams page truncated near its end in our extract); Agent Profiles, Google Chat, Linear and Jira pages not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Factory's "Delegations" let teams send work to its Droid agent from Slack, Microsoft Teams, Google Chat, Linear and Jira. Every shared (channel/space/issue) request runs as an admin-configured **Agent Profile** (model, instructions, plugins, compute, Git credentials, connectors), while DMs run as the sender with personal credentials. The Slack app supports full-thread context, image input, artifact upload, and **code channels** (a dedicated Slack channel per session showing repo, branch and a live diff). The Teams app is thinner: Droid only sees the mentioning message, and interactive question forms are not supported. This is the clearest documentation of how one agent backend is fanned out to several chat front ends with uneven capabilities.

## Detailed notes

### Delegations overview
- Paid plan, Manager/Owner role, permission to install the app in each tool. Delegators need a Factory account with a matching email.
- **Org Default Agent Profile** must be saved before any app connects; it serves every Slack, Linear, Microsoft Teams and Google Chat request (Jira can name a custom profile).
- **Identity split:** DMs to Factory (Slack, Teams, Google Chat) run as the sender with personal Git credentials and connectors; channel and space requests run as the Agent Profile.
- **Repository access for shared runs** comes from the profile only: GitHub App installation (GitHub / GHES) or a GitLab group access token; if the profile's environment includes a repo it can't access, the delegation fails before starting.
- Personal defaults: DM delegation machine (own computer or environment), default model and reasoning level (if org policy allows), personal instructions appended after the profile's.
- Governance note: Factory-authored PRs can be approved by the requester; the page goes on to describe requiring independent GitHub review (section only partly read).

### Slack
- `@Factory` in an invited channel thread, or DM the app. Include repo, outcome and verification steps.
- Droid uses the full thread as context, accepts images, posts messages/files/artifacts/result videos, receives follow-ups and attachments, and handles CI in a subagent after creating a PR. Slack links to the session.
- **Code channels:** for substantial work Droid opens a Slack channel named after the task (or the user posts `!new`); the original thread gets a "Working on this in #channel" notice. In the channel, no mention is needed; Slack shows repo, branch and a diff against base (withheld if it may contain secrets or is binary or too large). Ask Droid to archive when done; idle 7 days triggers a warning and archive 24 h later. Depends on Slack's own code-channels feature.
- Commands: `!new`, `!connect` (SSH instructions to the machine running the session), `!help`.

### Microsoft Teams
- Works in standard and private channels, group chats and 1:1 chats. Tenant linking (Microsoft consent, possibly admin approval) and app installation in the team are separate steps.
- Start a post, pick `@Factory` from the mention picker, describe the task. Droid receives only the mentioning message, not earlier thread messages; paste error messages and acceptance criteria.
- Status updates in the thread; for code changes Droid opens a PR and returns its URL. Follow-ups require mentioning `@Factory` again in the same thread; questions are answered by a new mention because Teams does not support interactive question forms.

## Key quotes
1. "A code channel is a Slack channel dedicated to one Factory session." (Slack, Code channels)
2. "Droid receives the message that mentions it, not earlier messages in the channel or thread." (Teams, Delegate a task from a channel)
3. "Teams does not support interactive question forms" (Teams, Follow progress and send follow-ups)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-040 (Factory Droids) lists Automations triggered by Slack messages | Delegations (Slack, Teams, Google Chat, Linear, Jira) are a separate, interactive mechanism | ✅ consistent; adds detail |

## Relevance to our framework
- **Company size:** startups and SMBs; Agent Profiles map well to an SMB with a platform owner. Solo founders would mostly use DMs.
- **Build vs reuse:** zero build for Factory customers; not reusable as our own layer.
- **License / neutrality:** proprietary; Factory is multi-model, but the harness and compute are Factory's.
- **Integration pattern to copy:** a single "agent profile" object (model, instructions, plugins, compute, Git credentials, connectors) that every chat adapter resolves to; personal-vs-shared identity by conversation type; per-task code channel with live diff for big work; `!connect` SSH handoff to the running machine; explicit acknowledgment that Teams parity lags Slack (no thread history, no interactive forms).
