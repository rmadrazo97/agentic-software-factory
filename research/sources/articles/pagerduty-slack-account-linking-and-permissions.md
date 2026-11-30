# PagerDuty Slack Integration Guide (+ Slack User Guide)

> **Source record**
> - **ID:** S-120
> - **Author / org:** PagerDuty (product documentation)
> - **Type:** article (official docs pages)
> - **Date:** unknown (living docs; no date shown)
> - **URL:** https://docs.pagerduty.com/integrations/slack-integration-guide (old URL https://support.pagerduty.com/main/docs/slack-integration-guide redirects here)
>   - Supplement: https://docs.pagerduty.com/integrations/slack-integration-guide/slack-user-guide
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (both pages read through a fetch tool that summarises; the quotes were checked against the raw page HTML; FAQ answers and any audit-log page were not read)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
PagerDuty's Slack app is a mature example of a shared operational bot that many employees act through, with explicit identity mapping and role enforcement. A workspace-level install maps one PagerDuty account to a Slack workspace, then **each person links their own Slack identity to their PagerDuty user**; every action taken from Slack is then checked against that PagerDuty user's role. Unlinked Slack users get a deliberately narrow, admin-controlled path (declare an incident on selected services). Configuration rights are tiered across PagerDuty roles and Slack admin roles. This is the identity-and-permission model our chat adapters need, already validated in a high-stakes setting (incident response).

## Detailed notes

### Setup roles (Integration Guide)
- Initial configuration (mapping a PagerDuty account to a Slack workspace) needs a PagerDuty Admin, Global Admin or Account Owner role; installing the app needs a Slack workspace admin or owner.
- Channel connections for a service or team can be managed by Team Managers, Admins and Account Owners; Responders are view-only. A Manager without access to a service or team is view-only for it; Restricted Access managers cannot manage their team's connections.
- Only Slack Admins or Slack app Managers can create service-to-channel connections, otherwise a Slack admin must approve the app update.
- You can only configure channels you can see in Slack; channels you lack access to do not appear.
- Multiple Slack workspaces can be connected to multiple PagerDuty accounts (the User Guide separately says one account configuration per Slack workspace).

### Identity linking
- Each user links their Slack and PagerDuty accounts themselves (a slash command run in a public channel, then a PagerDuty login); a matching command unlinks.
- Linking is required to take PagerDuty actions from Slack and to create channel connections.
- One requested Slack scope exists specifically to associate actions taken by users in Slack with their PagerDuty user accounts.

### Permission enforcement
- Acknowledge, resolve, view details, add notes, escalate and run incident workflows from Slack all follow the user's standard PagerDuty permissions; actions sync both ways.
- Two notification modes per channel: **Responder** (action buttons) and **Stakeholder** (no buttons), so read-only audiences are a first-class concept.
- Some commands only work in a dedicated incident channel (paging, publishing to the external status page). External status updates can be drafted for review before posting.

### Unlinked users
- By default only linked users can declare incidents. An admin option lets any Slack user declare incidents, but only on services the admin exposed to unlinked users; otherwise unlinked users can use a configured Slack workflow. Declaring without a service requires a linked account. Unlinked users cannot take the other actions.

### Slack scopes
- Always-requested bot scopes cover posting, channel management, bookmarks, reading user info and DMs for account association. Optional scope groups (file reading, channel history for post-incident evidence, private-channel ingestion, an MCP connection) can be declined or turned off later.

### Not covered in what we read
- No description of an audit log for Slack-originated actions in these pages.

## Key quotes
1. Integration Guide: "By default, only Slack users with a linked PagerDuty account can declare an incident."
2. Integration Guide: "Only Slack Admins or Slack app Managers can create PagerDuty service to Slack channel connections."
3. Integration Guide, scopes: "Required to associate actions taken by users in Slack with their corresponding user accounts in PagerDuty."
4. User Guide: "When linking notification channels, you will only be able to view channels that you have permission to access in Slack."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none: our docs make no claims about chat identity mapping) | New topic for Q10 | — |

## Relevance to our framework
- **Company size.** Unnecessary for **solo (1–5)**, where one or two people can share an admin identity. Needed from **startup (5–30)** and essential for **SMB (50–150)**, where non-engineers and stakeholders sit in the same channels as engineers.
- **Build vs reuse.** We reuse the platform's own primitives (Slack/Teams app install, OAuth, slash commands, channel membership). What we must build is small but unavoidable: a per-user link table (chat user ID → factory user → VCS identity), a role check on every command, and a "Responder vs Stakeholder" channel mode. This is a few hundred lines in the adapter, not a product.
- **License and neutrality.** Notes only; the pattern is vendor-neutral and applies equally to Slack, Teams and Telegram (Telegram has no workspace admin, so the factory itself must own the allow-list).
- **Integration pattern.** Copy PagerDuty's model: (1) admin installs once per workspace; (2) each user self-links via a command plus OAuth to the factory/VCS; (3) every action checks the linked user's factory role; (4) unlinked users get only an admin-scoped "request" verb (file an intake item), never trigger/merge/deploy; (5) channels are configured as action channels or watch-only channels.
