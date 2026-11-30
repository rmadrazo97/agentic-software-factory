# GitHub Copilot: "Manage and track agent sessions" (agents panel, steering, continue in another client, stop/archive/share, query past sessions) + changelogs "A mission control to assign, steer, and track Copilot coding agent tasks" (2025-10-28) and "Introducing the Agents tab in your repository" (2026-01-26)

> **Source record**
> - **ID:** S-595
> - **Author / org:** GitHub (Copilot documentation and changelog)
> - **Type:** platform documentation + changelog entries
> - **Date:** changelogs 2025-10-28 and 2026-01-26; docs page living, read 2026-11-30
> - **URL:** https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents ; https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/ ; https://github.blog/changelog/2026-01-26-introducing-the-agents-tab-in-your-repository
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: all three pages read through a summarising fetcher (not raw text); quotes below are as returned by that fetcher.
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-041 Copilot agents/Agent HQ and S-324 session links in commits)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
GitHub's answer to "many agent sessions" is a session list built into the forge. **Mission control** (Oct 2025) put task status, session logs, Overview and Files-changed tabs in one view, with **steering** (input applied after the current tool call; feedback also via comments in Files changed), quick links to the PR, and "continue in" Codespaces, VS Code or the GitHub CLI. The **Agents tab** (Jan 2026) moved this into every repository beside Code, Issues and PRs: all the repo's sessions, one-click PR links, grouped and readable logs, and "Continue in Copilot CLI". The current docs add cross-client continuity (start in the Copilot app, steer from GitHub Mobile, review on github.com, resume in the CLI and open the PR), **stop** (ends the Actions run, keeps pushed commits), archive, sharing (cloud-agent sessions shared by default with anyone who can see the repo; local sessions private unless shared view-only), and **natural-language queries over your own past sessions**. Each cloud-agent commit is authored by Copilot with the requester as co-author and links to the session log; each steering message costs AI credits; steering is not available for third-party agents.

## Detailed notes

### Mission control (changelog 2025-10-28)
- One task view: progress, session logs, status; logs beside Overview and Files changed.
- Steering mid-run; Copilot applies it after the current tool call; feedback by chat or by commenting in Files changed.
- Switch between tasks; quick links to the related PR.
- Start tasks from the agents panel, github.com/copilot/agents, github.com, `/task` in Copilot chat, GitHub Mobile; choose a custom agent.
- Continue in Codespaces, VS Code Insiders or the GitHub CLI. Collaborating on a task requires write access.
- Key line (as fetched): "See task status at a glance and jump in when Copilot needs your input."

### Agents tab (changelog 2026-01-26)
- Tab inside each repository listing all its Copilot coding-agent sessions; create sessions, switch tasks, archive, page through history.
- One-click link to each session's PR; improved logs (grouped tool calls, inline previews, expandable diffs, visible bash commands).
- "Continue in Copilot CLI" gives a command to resume locally. Requires the coding agent enabled on the repo.

### Manage and track agents (docs)
- Agents panel on any GitHub page or the Copilot home page shows your sessions and sessions others started for you; a session view shows logs, progress, token usage and session length.
- Logs show reasoning and tools; the agent runs in an ephemeral environment and can run tests and linters before pushing.
- Commits authored by Copilot, requester as co-author, commit message links to session logs, commits signed ("Verified").
- Steering: type a follow-up; applied after the current tool call; "Each steering message consumes AI credits"; not available for third-party coding agents.
- Continue from another client: cloud-sandbox sessions are not tied to the starting device; example path app → mobile → github.com → Copilot CLI (`/resume`, Sessions tab) to finish and open a PR.
- Stop: "Stopping a session ends the GitHub Actions run and preserves any commits already pushed." Archive only stopped sessions; cloud sessions cannot be deleted, local ones can.
- Sharing: cloud-agent sessions shared by default in the repo's "All sessions" view; local sessions (CLI, VS Code, JetBrains, Copilot app) unshared by default, shareable view-only; viewers cannot steer.
- Query past sessions in Copilot Chat ("Show me sessions where the agent struggled or I had to correct it multiple times"), requires session sync and an org policy; CLI uses `/chronicle`.
- Not covered on the page: status labels, filters, notifications, concurrency limits.

## Key quotes
1. "See task status at a glance and jump in when Copilot needs your input." (changelog 2025-10-28, as fetched)
2. "Copilot implements your input after it finishes its current tool call." (docs, Steer an agent session, as fetched)
3. "Stopping a session ends the GitHub Actions run and preserves any commits already pushed." (docs, Stop a session, as fetched)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-041: Agent HQ "Mission Control" UI | Mission control is a 2025-10-28 changelog feature; since 2026-01-26 the per-repo Agents tab holds the session list | ✅ confirmed, refined |
| S-324: Copilot links commits to session logs | Commits authored by Copilot, requester co-author, message links to session logs, signed | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** *the forge is the board*: sessions listed per repository beside PRs, each with a PR link, logs as evidence, steering that waits for a tool-call boundary, and stop that keeps pushed commits. Sessions are visible to the team by default, which supports one quality bar.
- **(b) Lightest adoption:** the factory should not build a session board of its own for lane C; put the work-item key and run/session link in the branch name, PR body and commit trailer (S-324 pattern), so any forge view (GitHub Agents tab, PR list, Linear) already shows session ↔ PR ↔ item. Steering semantics for factory runs: queue input until the next tool boundary.
- **(c) Values:** fits *the client owns it* (state lives in the client's forge) and *protect human attention*. Vendor-locked: the Agents tab lists Copilot sessions only (third-party agents cannot be steered), so it is a view, not the factory's queue (*seams, not vendors*).
