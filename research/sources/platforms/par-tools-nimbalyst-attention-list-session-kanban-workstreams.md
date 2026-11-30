# Nimbalyst docs: "Agent Window & Session Management" (attention list, session kanban by phase, background launcher, self-pacing wakeups), "Workstreams", "Worktrees" and the tracker's "Kanban and List" views (items linked to sessions)

> **Source record**
> - **ID:** S-598
> - **Author / org:** Nimbalyst (formerly Crystal, stravu)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30
> - **URL:** https://nimbalyst.com/llms.txt ; https://nimbalyst.com/docs/session-management/agent-window-and-session-management/ ; https://nimbalyst.com/docs/session-management/workstreams/ ; https://nimbalyst.com/docs/developer-features/worktrees/ ; https://nimbalyst.com/docs/task-management/kanban-and-list/ (all read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the four doc pages; licence and pricing taken from llms.txt (the open-source page itself not read).
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-494, which covers Nimbalyst's provider login only)
> - **Content policy:** notes only (copyrighted documentation; app licensed MIT per llms.txt)

## Summary
Nimbalyst is a desktop (and iOS/web) workspace that runs parallel Claude Code and Codex sessions on the user's own subscription, with an **MIT** licence for the desktop and iOS apps (per its llms.txt) and a paid team wiki. Three of its mechanisms answer "what needs me" and "which work is this": an **Agent Attention List** that badges and groups sessions that are running, unread or **Awaiting Input** "so a blocked agent does not disappear into session history"; a **Session Kanban** grouping all sessions by phase (Backlog, Planning, Implementing, Validating, Complete) with a live transcript peek on hover; and a **tracker** (kanban, list, tag board) whose items show their **linked sessions**, from which a worktree session can be launched with the item as context. **Workstreams** group related sessions with one combined view of files changed (and are explicitly *not* isolation), while **worktrees** give a session its own branch and folder. Agents can schedule their own wakeups (60 s to 7 days) that fire an OS notification.

## Detailed notes

### Agent window
- Three areas: session list, transcript, right panel switchable between Edited Files (uncommitted changes, commit controls), **Review** (the queue of changes waiting on your approval) and Chat with Session.
- New session menu: regular, New Worktree, New Blitz, New Terminal, New Super Loop, New Meta Agent (availability depends on developer mode and alpha flags).
- Search sessions by title or transcript content; turn summary stats per agent turn (e.g. "Finished in 6m 57s, 3 files +45 -12"); start a session from a document (pre-filled @file).
- Background launcher (Cmd/Ctrl+Shift+N) from any mode: choose agent, model, effort; mention files and tracker items; sending starts the session in the background and keeps you where you were.
- Session Kanban (Cmd/Ctrl+Shift+K): phases Backlog, Planning, Implementing, Validating, Complete; hover → live transcript peek.
- Self-pacing wakeups: agent picks 60 s – 7 days; persist across restarts but fire only while the app runs; OS notification opens the session; Cancel / Fire now controls.
- Attention list: badge on the Agent icon when sessions are running, unread or waiting; grouped by what they need, including an Awaiting Input group (screenshot shows "166 need attention").

### Workstreams
- A group of related sessions (tabs) with one combined edited-files view; forms automatically when a session gains a sibling; `/launch-new-session` lets the agent spin off a sibling (or an isolated top-level session if asked).
- By default sessions in a workstream share the same folder and branch: grouping "does not itself isolate their file changes". Worktree is a separate, independent choice.

### Worktrees
- Own branch and directory; needs developer mode and git. Three entry points: New Worktree; **from a Tracker item** (isolated session with the item linked as context); from Pull Request mode, "Open in Worktree" on a PR branch.

### Tracker views
- Kanban by status per item type (e.g. Bugs: To Do, In Progress, In Review, Done), list and tag board, saved views; cards show type, title, priority, owner; the detail panel shows fields, content and **linked sessions**. Filters include Mine, Unassigned, High Priority, Edited by Others.

### Licence and pricing (llms.txt)
- MIT for the desktop and iOS apps; free for individuals; Wiki Teams $20/user/month (free in beta); agent usage billed through the user's own Anthropic or OpenAI account.

## Key quotes
1. "The attention list groups sessions by what they need, so a blocked agent does not disappear into session history." (Agent window, Agent Attention List caption)
2. "grouping sessions does not itself isolate their file changes." (Workstreams and worktrees)
3. "From a Tracker item, choose the worktree action to launch an isolated session with that item linked as its context." (Worktrees)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-494: Crystal deprecated (Feb 2026) in favour of Nimbalyst | Nimbalyst docs current, sessions/worktrees/tracker documented, MIT apps | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** *work item → worktree session* launched from the item with the item as context, and the item showing its linked sessions; an *attention list* grouped by "what it needs from you"; phase lanes (Planning → Implementing → Validating) for sessions.
- **(b) Lightest adoption:** this is exactly `factory start <item>` plus a backlink: the factory records each `factory start` and each run against the item, so every door can list "sessions on this item" and "items awaiting you". No tracker of our own: the client's tracker keeps the board (*the client owns it*), the factory supplies the link and the state.
- **(c) Values:** fits *protect human attention* (one grouped list of asks) and *everyone builds* (launch from an item, no git knowledge needed for the link). Nimbalyst's own tracker and wiki would be a second store; borrow the link, not the store (*thin by default*).
