# Claude Code docs: hooks reference (Notification matchers, Stop, TaskCompleted, WorktreeCreate, workspace trust) and "Run parallel sessions with worktrees" (`--worktree`, enforced isolation checks, what worktrees share)

> **Source record**
> - **ID:** S-590
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30
> - **URL:** https://code.claude.com/docs/en/hooks ; https://code.claude.com/docs/en/worktrees (both read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the hooks reference is ~300 KB; read in full were the Notification, Stop, TaskCompleted, WorktreeCreate and Security considerations sections plus the event list. Worktrees page: Start Claude in a worktree, How Claude Code enforces isolation, Isolate subagents, cleanup, What worktrees share. Not read: hook I/O details, other events, troubleshooting.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Two vendor mechanisms turn a local agent session into something a supervisor can watch. **Hooks**: Claude Code fires a `Notification` hook with typed matchers — `permission_prompt` (an approval has waited about six seconds), `idle_prompt` (finished about 60 s ago, no input), `elicitation_dialog`, `agent_needs_input` and `agent_completed` (background sessions, while agent view is open), quota auto-resume events and more — so a script can forward "needs you" to any channel. The `Stop` hook gets the final message and lists in-flight background tasks and scheduled wakeups so a hook can tell "done" from "paused"; stop hooks can force continuation but are capped at 8 consecutive continuations. `WorktreeCreate` lets a hook replace git worktrees with any VCS. **Worktrees**: `claude --worktree <name>` creates `.claude/worktrees/<name>/` on branch `worktree-<name>`, and while isolated Claude Code **blocks** edits and commands aimed at the main checkout — but the docs state the limits plainly: shell commands like `cp` or redirects that write into the main checkout are not caught, and worktrees share `.git`, project plugins and saved permission approvals. Worktree isolation is a collision guard, not a security boundary.

## Detailed notes

### Notification hook matchers (hooks reference)
- `permission_prompt` (tool approval or sandbox network request waited ~6 s), `idle_prompt` (~60 s after a reply with no typing), `auth_success`, `auth_storage_failure`, `elicitation_dialog`, `elicitation_url_dialog`, `elicitation_complete`, `elicitation_response`, `agent_needs_input` (a background session starts waiting, while agent view is open), `agent_completed` (a background session finishes or fails, while agent view is open), `quota_auto_resume_fired|stale|disabled`, `plugin_notification`.
- Hooks fire even if desktop notifications are disabled; `preferredNotifChannel` only changes how the user is alerted.

### Stop hook
- Runs when the main agent finishes responding (not on user interrupt; API errors fire `StopFailure`).
- Input includes `stop_hook_active`, `last_assistant_message` (use this, not the transcript, for notification hooks), `background_tasks` (id, type — shell, subagent, monitor, workflow, teammate, cloud session, MCP task — status, description, command…) and `session_crons` (scheduled wakeups), so hooks can distinguish "done" from "paused waiting on background work".
- A stop hook can block stopping (continue the turn); Claude Code caps this at **8 consecutive continuations** (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` raises it). `/goal` is a built-in session-scoped prompt-based Stop hook.

### TaskCompleted hook
- Fires when any agent marks a task complete via TaskUpdate, or an agent-team teammate ends its turn with in-progress tasks; input carries `task_id`, `task_subject`, optional description, teammate and team names. Used to enforce completion criteria.

### WorktreeCreate hook
- Fires for `--worktree`, `EnterWorktree`, subagents with `isolation: "worktree"`, workflows, background-session isolation and `remote-control` worktree mode; not for `git worktree add` run through Bash (use a `PreToolUse` Bash hook for that). Replacing it swaps git for SVN, Perforce, Mercurial; the hook must return the created path; `.worktreeinclude` is then not processed.

### Hook security
- Command hooks run with the user's full permissions.
- Interactive sessions hold back all settings-file hooks until the workspace trust dialog is accepted; **`-p` and SDK sessions treat the folder as trusted, so a repo's committed `.claude/settings.json` hooks run** even in never-trusted folders. Advice: review `.claude/`, use `--bare`, or pass `--settings '{"disableAllHooks": true}'`.

### Worktrees page
- `claude --worktree feature-auth` → `.claude/worktrees/feature-auth/`, branch `worktree-feature-auth`; omit the name for a generated one; add `.claude/worktrees/` to `.gitignore`; `.worktreeinclude` copies gitignored files such as `.env`. `-p --worktree` skips the trust check.
- Enforced isolation (four checks while isolated, also for subagents): block `Edit`/`Write`/`NotebookEdit` targeting the main checkout; block commands whose working directory is the main checkout or cannot be verified; block git redirected into the main checkout (`git -C`, `--git-dir`, `GIT_DIR`, `cd`); block commands whose git use cannot be verified from the text.
- Stated gap: checks read paths, working directories and command text; they do not track files a shell command writes, so `cp` or a redirect into the main checkout is not refused by them (normal permissions still apply).
- Subagents: `isolation: worktree` in frontmatter; clean worktrees removed immediately, dirty ones kept until a periodic sweep (`cleanupPeriodDays`); the sweep keeps worktrees with changes, untracked files or unpushed commits.
- Shared with the main checkout: the `.git` directory, project-scope plugins, **permission approvals** ("don't ask again" in a worktree saves to the main checkout's `.claude/settings.local.json` and applies to every worktree), and untracked skills/agents/commands read through from the main checkout.

## Key quotes
1. "`idle_prompt` | Claude finished responding about 60 seconds ago and you haven't typed since" (hooks, Notification)
2. "Claude Code applies an 8-consecutive-continuation cap" (hooks, Stop input)
3. "None of them tracks which files a shell command writes" (worktrees, How Claude Code enforces isolation)
4. "`-p` or SDK session: Claude Code never shows the dialog and treats the folder as trusted" (hooks, Workspace trust)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/model-access: hooks and settings from the worktree run in `-p`, even in a never-trusted folder [S-492] | Confirmed by the hooks security section; `--settings '{"disableAllHooks": true}'` is documented as the per-run off switch | ✅ confirmed; partly answers the model-access spike "can a `--settings` file turn project hooks off" |
| Brief: git worktrees as the vendor-neutral isolation standard | Claude Code uses git worktrees by default but they share `.git`, plugins and permission approvals; isolation is enforced only on paths and command text | ⚠️ worktrees isolate collisions, not trust |

## Relevance to our framework
- **(a) Pattern:** *typed "needs you" events* (permission waiting, idle, elicitation, background needs-input/completed) delivered to a hook the user controls; a Stop hook that can distinguish done from paused; a VCS-agnostic worktree-creation seam.
- **(b) Lightest adoption:** ship, in the `factory start` skill pack, an optional user-scope `Notification` hook that posts `permission_prompt`/`idle_prompt`/`agent_needs_input` for the item's session to the factory's chat door (item ID from the worktree path). It stays in the person's settings, opt-in. For the PoC personal mode, `--settings '{"disableAllHooks": true}'` is a documented way to keep worktree hooks from running.
- **(c) Values:** fits *doors, not a harness* (we configure, never wrap) and *protect human attention*. The worktree limits are a *safe by structure* warning: worktrees are fine for lane C collision avoidance but never a boundary for unattended runs — the factory's sandbox remains that.
