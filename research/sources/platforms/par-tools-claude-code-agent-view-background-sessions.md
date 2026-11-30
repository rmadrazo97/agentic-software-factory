# Claude Code docs: "Manage multiple agents with agent view" (`claude agents`, background sessions, needs-input states, PR labels, `claude agents --json`, worktree isolation per background session)

> **Source record**
> - **ID:** S-589
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30 (feature marked research preview)
> - **URL:** https://code.claude.com/docs/en/agent-view (read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read in full were Quick start, Monitor sessions (state table, row summaries, PR status, peek and reply), How file edits are isolated, What deleting a session removes, Manage sessions from the shell (incl. JSON), How background sessions are hosted (supervisor), Limitations. Skimmed or skipped: dispatch details, keyboard shortcuts, settings/provider, troubleshooting.
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-087, which only lists agent view among the five ways to run agents in parallel)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Agent view (`claude agents`, research preview) is Claude Code's local dashboard for many background sessions: one terminal screen listing every session **grouped by state** (Pinned, Ready for review, Needs input, Working, Completed), each row with a model-written one-line summary, its age, and a **pull-request label coloured by PR status**. A peek panel shows the exact question a blocked session is asking and lets you reply without attaching; `←` from any session backgrounds it (attended → unattended) and `Enter` attaches (unattended → attended). Background sessions run under a supervisor process, survive closing the terminal and sleep, and before editing they **move into their own git worktree** under `.claude/worktrees/`; they commit and push their branch and may open a draft PR, but never push to main, force-push or merge. `claude agents --json` exposes per-session `state` (`working`, `blocked`, `done`, `failed`, `stopped`) and `waitingFor` (e.g. `permission prompt`, `input needed`), which the docs name as the supported interface for status bars, schedulers or a supervising session.

## Detailed notes

### The loop
- Dispatch: type a prompt in agent view → a new background session; every prompt starts a new session (not a follow-up). `claude --bg` dispatches from the shell. Each session consumes subscription quota independently.
- Peek and reply (`Space`): shows the waiting question, a finished result, or the working status sentence; a reply joins the session's message queue; `/stop` stops it; permission prompts and dialogs cannot be answered from peek — you must attach.
- Attach (`Enter`/`→`): full interactive session; Claude posts a recap of what happened while you were away. Detach with `←` on an empty prompt.
- Background an open session: `/bg` or `←`. The footer of any regular session shows `← N agents` waiting on you, or `← N done`.
- `defaultToAgentsView` makes `claude` open agent view by default.

### States
- Working (animated), **Needs input** (yellow: a question, a permission decision, a sandbox network prompt, an MCP elicitation), Idle (dimmed), Completed (green), Failed (red), Stopped (grey). Separate icon shape for "process exited, will restart on reply" and for `/loop` sessions sleeping between iterations.
- Terminal tab title shows the awaiting-input count. While agent view is open, Claude Code sends a terminal notification when a background session starts needing input, finishes or fails (scheduled `/loop` sessions notify only when they need input).
- Row summaries come from a Haiku-class model at the end of each turn (and every few minutes in long turns); during work the row updates at most every 15 s from the session's own output without a model call. Summaries are billed like the session.

### Session ↔ PR mapping
- When a session opens or works on a PR, the row shows `#1234` (GitHub) or `!1234` (GitLab), linked. Detection: from `gh` command output that names a PR, or by looking up the branch after a push/checkout (retrying over the next five git/gh/glab/curl commands, so a PR created later still links). Several PRs → "3 PRs", coloured by the one most needing attention.
- Colours: yellow = waiting on checks or review, or checks failed; green = checks passed and no blocking review; purple = merged; grey = draft or closed. Docs: "review and merge the pull request when its number turns green".

### Isolation and git behaviour
- A dispatched background session moves into an isolated worktree before editing; worktree isolation is then enforced (see S-590). Skipped when the session was backgrounded from an existing session, is already in a worktree, or the directory is not git (unless a `WorktreeCreate` hook exists). `worktree.bgIsolation: "none"` turns it off per repo.
- Preserving work in its own worktree: commits without asking and pushes the branch when there is a remote; opens a **draft** PR when the task calls for it; **never** pushes to `main`/`master`, force-pushes or merges; the user's git instructions (task, CLAUDE.md, memory) take precedence. Every job ends with a report saying what it did and where the work is (path, branch, PR or answer).
- Deleting a session: agent view removes the Claude-created worktree including uncommitted changes; `claude rm` refuses while there are unpushed commits.

### Scripting interface
- `claude agents --json [--all] [--cwd]`: fields `id`, `cwd`, `kind`, `startedAt`, `state`, `pid`, `status` (`busy`/`waiting`/`idle`), `waitingFor`, `sessionId`, `name`. `blocked` always means the session needs something from the user; finished-and-waiting-for-next-instruction reads `done`. Files under `~/.claude/jobs/` are explicitly not a stable interface.
- Shell verbs: `claude attach|logs|stop|respawn|rm <id>`, `claude daemon status|logs|stop`.

### Hosting and limits
- A supervisor process hosts each session as its own process; unattached finished sessions are stopped after about an hour and resumed on reply; sessions survive sleep and auto-updates but stop on shutdown.
- Limitations: rate limits ("running ten agents in parallel uses quota roughly ten times as fast"), local only, Claude-created worktrees deleted with the session.

## Key quotes
1. "Dispatch new sessions, watch their state at a glance instead of scrolling through transcripts, and step in only when one needs you." (intro)
2. "`blocked` always means the session needs something from you before it can continue." (Read session state from a script)
3. "**Never**: pushing to `main` or `master`, force-pushing, and merging." (How file edits are isolated)
4. "running ten agents in parallel uses quota roughly ten times as fast as running one." (Limitations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-087: agent view lets the human "step in only when one needs you" | Confirmed, with the state model, PR labels and JSON interface detailed here | ✅ confirmed |
| F-003 lane C: "Questions go to the person, live" | Agent view routes questions to the person through the Needs-input group, footer count and terminal notification | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** a status board whose groups are *what the human must do next* (Needs input, Ready for review) rather than technical states; a row ↔ PR link coloured by CI/review state; a stable JSON state API (`state`, `waitingFor`) for other tools; per-session worktree with "commit/push/draft PR, never merge".
- **(b) Lightest adoption:** for lane C, `factory start` sessions can be dispatched with `claude --bg` in the item's worktree, and the factory can read `claude agents --json` (where present) to show "your session for item X is blocked/done" on its doors — read-only, no harness. The PR-colour rule ("green = ready to merge") is the same signal the factory's gates already compute server-side.
- **(c) Values:** strongly fits *protect human attention* and *doors, not a harness* (the person keeps Claude Code). Vendor-locked: the JSON is Claude Code's; other agents need their own adapter, so the factory's own status must come from its work items and PRs, with agent-specific state as an optional enrichment (*seams, not vendors*).
