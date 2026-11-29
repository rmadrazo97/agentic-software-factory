# Use ChatGPT in Slack / Set up and manage @ChatGPT in Slack and Microsoft Teams (Codex Cloud delegation)

> **Source record**
> - **ID:** S-108
> - **Author / org:** OpenAI
> - **Type:** article (product docs)
> - **Date:** unknown (docs undated)
> - **URL:** https://learn.chatgpt.com/docs/third-party/slack (reached via the old https://developers.openai.com/codex/integrations/slack, which now serves this page); also read: https://learn.chatgpt.com/docs/enterprise/chatgpt-slack-and-teams.md
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both pages read in full; the linked Help Center setup/user guides, workspace-connections and cloud-environment pages not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted product docs)

## Summary
OpenAI has folded the former `@Codex` Slack app into a general `@ChatGPT` app for Slack and Microsoft Teams. Admins create a "surface" per Slack workspace or Teams tenant and choose which plugins and company-owned "workspace connections" its service account may use. In Slack (not Teams, per these pages), ChatGPT can delegate repository work to a separate **Codex Cloud** task that runs as the requesting user in a published, workspace-shared cloud environment, with a private Allow/Deny approval card and "Follow along"/"Cancel" controls. The pages are a good reference for separating the bot's service identity from the user identity that runs the code.

## Detailed notes

### User flow in Slack (third-party/slack)
- Mention `@ChatGPT` in an enabled public or private channel; include the repository and context. Follow-ups: mention `@ChatGPT` again in the same thread.
- Personal account linking is separate from workspace setup: if prompted, click the link, connect Slack for the same workspace, then retry in the thread.
- **Codex Cloud delegation** (if enabled): repository work runs as a separate coding task **using the requester's account**. Environment selection picks from accessible **workspace-shared** cloud environments (personal ones excluded); naming the repo or environment in the prompt helps. Follow-ups in the same thread continue the same task when the same account runs them; a different account may start a separate task.
- **Approvals:** a private approval card with **Allow** / **Deny** when authorization is needed; optional **Follow along** (open the task) and **Cancel** controls for the requester. Channel members don't automatically get access to the underlying task.
- Results return to the thread; users should review answers, changes and reported checks before merging.
- Limits: Slack Connect channels (shared with another org) are not supported. Secrets should stay out of Slack prompts. Long threads: summarize the relevant context in the latest request.
- Migration: previous `@Codex` users start new requests with `@ChatGPT` after the admin enables the new app.

### Admin setup (enterprise/chatgpt-slack-and-teams)
- Roles: ChatGPT workspace admin (connect platform, create surface, choose plugins and workspace connections); Slack or Teams admin (approve and install; Teams admins also handle audience assignment and Microsoft consent); connection owner (company accounts); pilot owner.
- A **surface** defines where @ChatGPT is available and which tools it can use; one per Slack workspace (each Enterprise Grid workspace) or Teams tenant. "Selected channels only" scoping does not block DMs.
- Access model: @ChatGPT uses configured connections and conversation context; it does not inherit a person's file, app or private-channel access. Shared plugins use the company account's permissions, which may differ from the participant's own.
- **Enable Codex Cloud for Slack:** enable Codex Cloud, grant RBAC to the surface's service account and requesters, publish and share a cloud environment, verify user repo access. The service account does not need GitHub access.
- Teams setup is described only at a high level (details in a Help Center guide); features may differ between Slack and Teams. At launch, @ChatGPT has no memory.

## Key quotes
1. "The service account finds environments; the coding task runs as the requesting user." (enterprise page, Enable Codex Cloud for Slack)
2. "Slack Connect channels shared with another organization aren't supported by this flow." (Slack page, Start a request)
3. "A private approval card doesn't make the resulting channel reply private." (Slack page, Data usage)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10); no prior claim about Codex in Slack | `@Codex` is superseded by `@ChatGPT`; Codex Cloud delegation from Slack only | ✅ new; note the rename |

## Relevance to our framework
- **Company size:** startups and SMBs on ChatGPT Business/Enterprise; heavy admin setup (surfaces, shared environments, RBAC) is overkill for solo founders.
- **Build vs reuse:** zero build if the client standardizes on OpenAI; not a reusable component for our own orchestrator.
- **License / neutrality:** proprietary SaaS, OpenAI models only. Conflicts with ADR-0002 as a core path.
- **Integration pattern to copy:** a bot service identity that only *routes* (finds environments), while the code task runs under the requester's identity; private approval cards in a public thread; "Follow along" deep link to the full task view; per-workspace "surface" config listing allowed tools.
