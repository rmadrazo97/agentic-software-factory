# GitHub Copilot Spaces (shared, auto-synced context collections) and repository scope of Copilot cloud agent (single repo on Actions, multi-repo in cloud sandboxes)

> **Source record**
> - **ID:** S-234
> - **Author / org:** GitHub
> - **Type:** platform/repository (official documentation and changelog)
> - **Date:** docs undated (read 2026-11-29); changelog 2026-10-28
> - **URL:** https://docs.github.com/en/copilot/concepts/context/spaces (+ https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent, https://github.blog/changelog/2026-10-28-work-from-anywhere-with-a-new-connected-copilot-cloud-experience/; the two docs pages were read as raw Markdown via docs.github.com's article API)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Spaces concept page read in full; cloud agent page read for environments, repository scope, customizations and session context; the changelog read only through a fetch-tool summary. "Create Spaces", cloud sandboxes, connectors and dotfiles personalization pages not read.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (GitHub docs are CC BY 4.0 per the github/docs repository, not verified on these pages, so treated as notes only), short quotes

## Summary
GitHub separates **shared context** from **agent execution scope**. Copilot Spaces are curated collections of repositories, code, PRs, issues, free text (e.g. transcripts), images and uploads; GitHub-based sources stay in sync automatically, spaces can be owned by an organization with admin/editor/viewer roles, and they can be consumed from the IDE through the GitHub MCP server. On the execution side, the cloud agent's scope depends on the environment: GitHub Actions-based sessions change only the one repository named at task start, while sessions in GitHub-managed cloud sandboxes "can work across multiple repositories" in one organization, yet still work on one branch and open one PR per task. The October 2026 changelog lets users ask questions across several repos in an org, but pick a single repository for a code change. Together this shows a large vendor treating cross-repo *reading* as solved and cross-repo *writing* as constrained.

## Detailed notes

### Copilot Spaces
- Contents: repositories, code, PRs, issues, free-text (transcripts, notes), images, file uploads. Purpose: more relevant answers, one place per task, fewer repeated questions, onboarding and reuse "beyond chat history".
- Sync: GitHub-based sources update automatically as they change.
- Ownership/sharing: org-owned spaces shared to members as admin, editor or viewer (or no access); personal spaces private, shared with users, or public (view-only by default). Viewers only see sources they can access. Spaces mixing orgs or private plus org data may not work in Copilot in the cloud.
- Where usable: Copilot Chat on GitHub; IDEs via the GitHub MCP server. Questions consume AI credits like chat.

### Cloud agent repository scope (environment-dependent)
- Three environment choices: cloud sandbox, GitHub Actions-based, remote custom environment.
- Comparison table: Actions sessions "require a repository" and change only that one; cloud sandbox sessions "can span across repositories in one organization" and make changes across multiple repos. Actions supports custom compute/network/setup steps and self-hosted runners; cloud sandboxes honor firewall allowlists but no Actions setup steps.
- Limitations section: on Actions, changes only in the repository specified at task start, not across repos in one run; cloud sandbox sessions can work across repos; in both, one branch at a time and one PR per task.
- Context access: in Actions sessions the GitHub MCP server is limited to the working repo by default (broader access configurable); cloud sandboxes add connectors and personal MCP servers.
- Shared context mechanisms listed: custom instructions (personal, repository, organization), Spaces for shared context, custom agents and agent skills for delegated work, MCP servers, hooks; in cloud sandboxes a dotfiles repo brings personal instructions, skills and custom agents to sessions "across repositories".
- Chat sessions can't start with multiple repos auto-attached; multiple repos are picked with a repository selector.

### Changelog 2026-10-28 (summary only)
- One connected Copilot cloud experience across web, mobile, CLI, app, VS Code, Slack and Teams; sessions default to cloud sandboxes and save snapshots for resuming. Questions can span multiple repos in an org; code changes start from a chosen repository; repositories, Spaces or files can be attached as context; read-only mode in repos without write access.

## Key quotes
1. "GitHub files and other GitHub-based sources added to a space are automatically updated as they change" (Spaces, Why use Copilot Spaces?)
2. "Viewers can only see sources that they have access to." (Spaces, Individual-owned spaces)
3. "It cannot make changes across multiple repositories in one run. However, sessions that run in a cloud sandbox *can* work across multiple repositories." (Cloud agent, Limitations)
4. "Copilot can only work on one branch at a time and can open one pull request per task." (Cloud agent, Limitations)
5. "You cannot start a chat session with multiple repositories automatically attached." (Cloud agent, Session context)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-041: sandbox sessions can span multiple repos in one org; Actions sessions are single-repo; one branch and one PR per task | Same on the cloud agent page read here | ✅ confirmed |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** a curated, shared, auto-synced context set per client (repos, key issues, design docs, meeting notes) is a cheap onboarding artifact that both humans and agents use; access is checked per viewer.
- **(b) Declaring stacks and apps as code:** GitHub's split (Actions environment with repo-specific setup vs a generic sandbox spanning repos) suggests our Runner should declare whether a lane is single-app or multi-app, since setup and scope differ.
- **(c) Sharing context across apps:** separate *context collections* (read, many repos, shared with roles, served via MCP) from *write scope* (narrow, explicit). The "one PR per task" limit is a reminder that cross-repo writes need a coordinating work item above per-repo tasks.
- **(d) Stack-agnostic:** Spaces are content-agnostic (code, docs, transcripts).
- **Fit with `.factory/`:** a `contexts` concept (named, owner, sources, served as an MCP tool) could be a tool registered in the service and referenced by Agents' `tools`, rather than a new kind; permission is inherited from the viewer's VCS access, which matches our "Policy levels map to host teams" approach.
