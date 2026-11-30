# How coding agents record the originating request: Copilot `Agent-Logs-Url` trailer, Claude Code `Co-Authored-By` / `Claude-Session` attribution, Devin PR template (session URL + requester), Cursor cloud-agent metadata and commit credit, Factory Linear delegation, and the Linux kernel's tool-generated-content rules

> **Source record**
> - **ID:** S-324
> - **Author / org:** GitHub; Anthropic (Claude Code docs); Cognition (Devin docs); Cursor (Anysphere); Factory; Linux kernel community
> - **Type:** platform/repository (product docs and changelogs)
> - **Date:** GitHub changelog 2026-03-20; others living docs read 2026-11-29
> - **URL:** https://github.blog/changelog/2026-03-20-trace-any-copilot-coding-agent-commit-to-its-session-logs ; https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/track-copilot-sessions ; https://code.claude.com/docs/en/settings-reference.md (section "Git and attribution") ; https://docs.devin.ai/integrations/pr-templates ; https://docs.devin.ai/integrations/gh ; https://cursor.com/docs/cloud-agent/metadata ; https://cursor.com/docs/cloud-agent/settings ; https://docs.factory.ai/integrations/linear ; https://docs.factory.com/api-reference/analytics.md ; Linux `Documentation/process/generated-content.rst` and `coding-assistants.rst` (torvalds/linux master)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Claude Code settings reference, Devin PR-template and GitHub pages, Cursor metadata/settings, Factory Linear page, Factory analytics (sessions section) and both kernel docs read from source; GitHub changelog and Copilot "track sessions" page read via fetch summaries (the changelog shows no example trailer value). Not found: any Factory doc on commit trailers or co-author lines; Cursor's PR description format.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted docs; kernel docs GPL-2.0, short excerpts only)

## Summary
Every major coding agent now leaves a pointer from the code back to the conversation that produced it, but each does it differently and none links to the **customer request** itself; they link to the **agent session** and the **human who asked**. GitHub Copilot writes an `Agent-Logs-Url` trailer on every commit and lists the requester as co-author; Claude Code adds `Co-Authored-By: <model>` and, in cloud sessions, a `Claude-Session` trailer and a session URL in the PR; Devin's default PR description appends the session URL and the requester; Cursor exposes run metadata (source, owner, turn submitter, model) inside the VM and credits commits to whoever sent the turn; Factory attaches PR links back onto the Linear issue it was delegated and its analytics join sessions to issues and PRs. The Linux kernel asks humans to disclose tool use and, for short sessions, include the prompts in the changelog.

## Detailed notes

### GitHub Copilot cloud (coding) agent
- Changelog 2026-03-20: agent commits carry an **`Agent-Logs-Url` trailer** linking to the full session logs, a permanent link for review and audit. Commits are authored by Copilot with the human who gave the task as **co-author**.
- Docs: commits are signed ("Verified"); each commit message includes a link to the session logs so reviewers can see why a change was made; logs show reasoning, tools used and tests/linters run. Stopping a session keeps pushed commits.

### Claude Code (`attribution` settings)
- Commits get a git trailer, by default `Co-Authored-By: <model name> <noreply@anthropic.com>` (the model in use; subagent's model if a subagent commits). PR descriptions get a plain-text line ("Generated with Claude Code").
- `attribution.sessionUrl` (default true): in cloud and Remote Control sessions Claude adds a **`Claude-Session` trailer** to commits and the session URL to PR descriptions.
- All three are configurable or can be turned off; a CLAUDE.md or memory rule about attribution takes precedence unless set in managed settings.

### Devin
- PR description follows the repo's `pull_request_template.md`, or a Devin-only `devin_pr_template.md` (first match in a documented search order). With no template, the built-in default is a single Summary of what changed and why, and "the session URL and requester are appended to the description automatically."
- `/devin <prompt>` on a PR starts a session and replies with a session link. With user linking, PRs can be opened **as the requesting user**; enterprise "Commit authoring" settings choose Devin-only, co-authored, or user-as-author modes.

### Cursor cloud agents
- **Agent metadata API** (preview) inside the VM, readable by hooks and install scripts: `agent/id`, `agent/source` (WEBSITE, API, SLACK, AUTOMATIONS), `owner/*`, `turn/user-id` and `turn/user-email` (who submitted this turn), `turn/model`, `workspace/repo-url`, `workspace/branch-name`, `workspace/automation-id`.
- Team follow-ups: on multiplayer surfaces each turn "opens pull requests and credits commits under" the name of the person who sent the message; automations run as a service account.
- Linear integration: delegate an issue or `@Cursor` in a comment; status updates appear in Linear and a PR is created on completion.

### Factory (Droid) via Linear
- Droid receives the issue title, URL, description, labels and first page of comments; for code changes it is told to open a PR and return its URL, and Factory "attempts to attach pull request or merge request links from the final response to the issue."
- Each delegated session records a `delegation_activity` audit event with the requester, the identity it ran as, the Linear user ID and the issue ID, but never the issue text.
- Analytics API (private preview, Advanced Analytics): one row per session with **linked issues and pull requests**; cost attributed per PR, ticket (Linear or Jira) and project.

### Linux kernel: tool-generated content
- `generated-content.rst`: be transparent in cover letters and changelogs about which tools were used, their inputs, which portions they affected, and how the result was tested; "If code was largely generated from a single or short set of prompts, include those prompts"; for longer sessions, a summary of prompts.
- `coding-assistants.rst`: AI agents must not add `Signed-off-by`; only the human can certify the DCO and takes responsibility. A bug-fix workflow for assistants ends with a commit carrying a detailed message and a `Fixes:` tag, and the assistant must state what it could not build or test.

## Key quotes
- GitHub changelog: commits are "authored by Copilot, with the human who gave Copilot the task marked as the co-author."
- Devin docs: "The session URL and requester are appended to the description automatically."
- Kernel generated-content.rst: "If code was largely generated from a single or short set of prompts, include those prompts."
- Kernel coding-assistants.rst: "AI agents MUST NOT add Signed-off-by tags."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: every work item has an accountable human and an executing agent | Copilot (co-author = requester), Devin (requester appended, PR as user), Cursor (credit to turn sender), kernel (human signs off) all encode that split in git metadata | ✅ supports |
| F-003: Factory delegation via Linear | Confirmed; Factory attaches PR links to the issue and audits requester + issue ID | ✅ |

## Relevance to our framework
- **(a) Signals entering as requests:** agents record *who asked* and *which session*, not the upstream customer evidence. The factory must add the missing hop: the tracker key (which in turn links to the clustered customer evidence) in the PR and commits. Factory's "audit requester + issue ID, never issue text" is the right privacy posture for customer content.
- **(b) Dedupe and evidence:** session links (Copilot, Claude Code, Devin) are the cheap "evidence of process": reviewers can open the transcript instead of us copying it into the PR.
- **(c) Trace and close the loop:** adopt a **factory trailer block** that merges these vendor habits: `Refs: <tracker key>` (request), `Agent-Session: <URL>` (or the vendor's own `Agent-Logs-Url` / `Claude-Session`), `Co-Authored-By: <agent>` and the human requester as the accountable author/co-author, with no agent `Signed-off-by`. Use vendor PR-template hooks (Devin's `devin_pr_template.md`, the repo PR template for others) to force a "Request:" field. Cursor's metadata keys show what a commit-msg hook could stamp automatically (source, requester, model).
