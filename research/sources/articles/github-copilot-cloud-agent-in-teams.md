# Integrating Copilot cloud agent with Teams / Shared agentic work with GitHub Copilot in Microsoft Teams

> **Source record**
> - **ID:** S-111
> - **Author / org:** GitHub
> - **Type:** article (product docs + changelog)
> - **Date:** docs undated; changelog 2026-08-21 (earlier public-preview changelog 2025-09-19 seen in search results, not read)
> - **URL:** https://docs.github.com/en/copilot/how-tos/copilot-integrations/integrate-cloud-agent-with-teams; also read: https://github.blog/changelog/2026-08-21-shared-agentic-work-with-github-copilot-in-microsoft-teams
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both pages read through a fetch tool that returns a model-written summary, not raw text; quotes below are as returned by that tool.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs)

## Summary
GitHub's Copilot cloud agent (formerly "coding agent") can be driven from Microsoft Teams through the GitHub app for Teams: `@GitHub <task>` in a channel, group chat or private chat starts an asynchronous session in a cloud sandbox that investigates, changes code and opens a PR. The whole thread becomes context, anyone can add input, but only people with write access to every selected repository can trigger or steer changes. The August 2026 changelog frames it as "shared agentic work" (including handing off meeting action items) and says it is in public preview on paid Copilot plans, billed in AI credits plus separately billed sandbox usage. This is the main coding agent with first-class Teams support from a vendor that also owns the VCS.

## Detailed notes

### Setup (docs)
- Paid Copilot plan and a Teams account; for org/enterprise plans the cloud agent policy is on by default but can be disabled; cloud sandboxes must be enabled (changelog says an admin enables cloud agent and sandboxes for org users).
- Install the GitHub app once per team; each member links their GitHub account by mentioning `@GitHub`; optionally set a channel default repository (`@GitHub settings`); `@GitHub help` lists commands. Existing GitHub Notifications users get the combined app on update.

### Invocation and repo selection
- `@GitHub <task>` in channel, group chat or private chat, or as a reply to a GitHub notification. Inline syntax: `repo=OWNER/REPO branch=BRANCH`.
- A session can span up to 11 repositories under one owner; the user needs write access to all of them. DMs have no default repository.
- Model can be picked from a picker or named in the request; applies to that conversation.

### Permissions and identity
- Only users with write access to every selected repository can trigger or steer; any participant can add input. Guests and outside collaborators cannot start or steer.
- DM: acts as the user's linked GitHub account. Shared context: artifacts are created under the **app identity**, and repository rulesets can require one extra approval for PRs created through Teams (on by default per docs; changelog: a repo needing two approvals would need three).

### Progress, handoff, extras
- Session details card: repos, issue/PR links, model, task status. **Open canvas** side panel with plan, file changes and PR overview, read-only and permission-filtered.
- Work runs asynchronously; continue steering from Teams or pick up the artifacts in GitHub, the terminal, an editor, Copilot CLI or the Copilot app.
- Can create issues (including parent/child) from the thread. Repo-configured MCP servers are available; personal MCP servers only when the user owns the session. Copilot Memory (repository facts, preferences) on by default for individual plans, admin-enabled for orgs.
- Limitation noted: the entire thread is captured as context and stored in generated artifacts; use a DM or a new thread to limit context.

## Key quotes
1. "Participants with write access to the repository can trigger Copilot to make changes." (changelog, 2026-08-21)
2. "The canvas is read-only." (docs, status and monitoring)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10); our ADR lists Teams as an intake seam | GitHub ships a Teams front end for its cloud agent, in public preview | ✅ new; confirms Teams is a real coding-agent surface |

## Relevance to our framework
- **Company size:** SMBs on Microsoft 365 plus GitHub (the typical Teams-centric shop); startups less often use Teams.
- **Build vs reuse:** zero build for GitHub Copilot customers; not reusable for our orchestrator.
- **License / neutrality:** proprietary; multi-model within Copilot, but locked to GitHub as VCS and GitHub's sandbox.
- **Integration pattern to copy:** permission check = write access to the target repos (reuse the VCS permission model instead of inventing one); app identity for shared contexts plus an extra required PR approval as a compliance control; read-only "canvas" side panel for progress; meeting-chat action items as an intake path.
