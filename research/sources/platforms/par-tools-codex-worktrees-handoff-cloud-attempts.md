# OpenAI Codex: "Worktrees" (Local ↔ Worktree Handoff in the ChatGPT desktop app), "Codex Cloud", the `codex cloud` / `codex apply` CLI, and best-of-N `--attempts` (1–4) in the Codex source

> **Source record**
> - **ID:** S-593
> - **Author / org:** OpenAI (Codex documentation and the Apache-2.0 `openai/codex` repository)
> - **Type:** platform documentation + repository source
> - **Date:** living docs, read 2026-11-30; source file read from `main` on 2026-11-30
> - **URL:** https://learn.chatgpt.com/docs/environments/git-worktrees ; https://learn.chatgpt.com/docs/cloud ; https://learn.chatgpt.com/docs/developer-commands (all read as `.md`; index at https://developers.openai.com/codex/llms.txt) ; https://github.com/openai/codex/blob/main/codex-rs/cloud-tasks/src/cli.rs
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Worktrees and Codex Cloud pages and the cloud-tasks CLI source; 🟡 developer-commands read only for `codex apply` and `codex cloud` (its option tables are rendered components absent from the Markdown, so flag details come from the source file).
> - **Cited in:** —
> - **Agenda:** Q34 (complements S-096 Codex CLI and S-532 Codex governance)
> - **Content policy:** notes only (copyrighted docs; Codex source is Apache-2.0, identifiers quoted)

## Summary
Codex now lives in the ChatGPT desktop app (with a mobile app able to control a connected computer). Its **Worktrees** page frames parallel local work as **foreground (Local) vs background (Worktree)**, with a **Handoff** action that moves a chat *and its code* between the two in either direction; Codex performs the git steps because git allows a branch to be checked out in only one worktree. Codex-managed worktrees start in detached HEAD under `$CODEX_HOME/worktrees`, copy gitignored files listed in `.worktreeinclude`, are capped at the **15 most recent** by default, and are snapshotted before deletion so a chat can restore them. Scheduled tasks run on dedicated background worktrees. **Codex Cloud** runs each task in its own cloud workspace that keeps working while the computer sleeps. From the terminal, `codex cloud exec` submits a cloud task, `codex cloud list --json` returns tasks with status for scripting, and `codex apply` applies a cloud task's latest diff locally (non-zero exit on conflict). The Codex source defines `--attempts` as "Number of assistant attempts (best-of-N)", **1 to 4**, with `--attempt N` on `diff`/`apply` to pick which attempt to inspect or apply — the human selects the winner.

## Detailed notes

### Worktrees and Handoff (desktop app)
- Repository, worktree and commands stay on the computer (or its remote dev environment); the mobile app starts, guides, approves and reviews worktree chats on that connected computer.
- Terminology: Local checkout; Worktree (created by the app); **Handoff** = moving a chat between Local and Worktree, with Codex handling git.
- Why: work in parallel without disturbing Local; queue background work while staying focused on the foreground; move a chat into Local later to inspect, test or collaborate.
- Flow: select Worktree, optional local environment (setup scripts), choose a starting branch (main, a feature branch, or current branch with unstaged changes — these are applied to the worktree), submit. Then either stay on the worktree ("Create branch here", commit, push, open a PR) or **Hand off** to Local (to use your IDE or the single running dev server). Handing back returns the chat to the same worktree.
- `.worktreeinclude` lists gitignored files to copy (e.g. `.env`); `AGENTS.override.md` is copied automatically; symlinks skipped; no overwrite.
- Branch limitation explained: a branch checked out in a worktree cannot be checked out elsewhere (`fatal: 'feature/a' is already used by worktree`); use Handoff instead.
- Cleanup: keeps the most recent 15 Codex-managed worktrees by default (configurable); never auto-deletes one tied to a pinned or in-progress chat; deletes on chat archive or when over the limit, after saving a snapshot that can be restored. Worktree root is configurable.

### Codex Cloud
- Run coding tasks remotely from web, mobile or desktop; start with or without a repo (default environment) or a published, reusable environment; each task has its own workspace and keeps working while the computer is asleep; review changed files and results, request follow-ups, commit or open a PR; network secrets and limited destinations per environment; start from the CLI or Slack.

### CLI (developer-commands + source)
- `codex cloud` (interactive picker), `codex cloud exec` (submit; `--env ENV_ID` required; `--attempts` default 1, accepted range 1–4, error text "attempts must be between 1 and 4"; `--branch` defaults to current), `codex cloud list` (`--json` → `tasks[]` with `id`, `url`, `title`, `status`, `updated_at`, `environment_id`, `environment_label`, `summary`, `is_review`, … plus a cursor).
- `diff <TASK_ID> [--attempt N]` and `apply <TASK_ID> [--attempt N]` (1-based). `codex apply` prints patched files and exits non-zero if `git apply` fails (e.g. conflicts).

## Key quotes
1. "You can think of Local as the foreground and Worktree as the background. Handoff lets you move a chat between them." (Worktrees)
2. "Git only allows a branch to be checked out in one place at a time" (Worktrees, Working between Local and Worktree)
3. "Number of assistant attempts (best-of-N)." (`codex-rs/cloud-tasks/src/cli.rs`, doc comment on `--attempts`)
4. "By default, Codex keeps your most recent 15 Codex-managed worktrees." (Worktrees, cleanup)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "OpenAI Codex cloud tasks and best-of-N" | `codex cloud exec --attempts` 1–4, per-attempt `diff`/`apply`; selection is manual | ✅ confirmed (from source code; docs tables not readable as Markdown) |
| Brief: Codex is "the Codex app" | Codex is now part of the ChatGPT desktop app; docs moved to learn.chatgpt.com | ⚠️ naming changed |

## Relevance to our framework
- **(a) Pattern:** *foreground/background* as the mental model for attended vs unattended, with an explicit **Handoff** that moves code via git; a worktree cap with snapshot-before-delete; *best-of-N with human pick* (1–4 attempts, per-attempt diff/apply); a scriptable `list --json`.
- **(b) Lightest adoption:** the factory's lane C needs only the git half: an item has one branch; `factory start` checks it out in a worktree (background) or the person's checkout (foreground); handoff = push + check out elsewhere. Best-of-N stays a harness feature the person may use; the factory sees only the attempt that becomes the item's PR. A worktree cap per machine mirrors `maxOpenPRs` at the local level.
- **(c) Values:** *borrow proven parts* (git worktrees) and *doors, not a harness* (Codex stays the person's tool). Best-of-N multiplies review load; it fits *protect human attention* only if the person (not the factory queue) picks the winner before a PR exists.
