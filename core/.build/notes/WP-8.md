# WP-8 Launcher: notes

Owned: `packages/launcher/src/**`. No manifest, tsconfig, lockfile or git touched. Request: `.build/requests/WP-8.md` (kit text and MCP URL source).
State: tsc, Biome, dependency-cruiser pass. Tests: 45 (origin 13, claude unit 16, start with a temp repo and fake `claude` 16).

## For WP-7 (how the CLI calls it)
`factoryStart({ key, agent, reviewed? }, { api, apiToken, kitText, mcpUrl?, cwd: process.cwd(), env: process.env, now: () => new Date(), out: console.log })` → `{ ok: true, exitCode, signal, worktree, branch, created }` or `{ ok: false, code, message }` (codes: `START_REFUSALS`). Print `message` and exit non-zero on a refusal; exit with `exitCode` otherwise. `api` needs `status`, `needsYou`, `config` only (`LauncherApi`). The CLI reads the 0600 API token file; the launcher never reads a file.

## Choices (one line each)
- Order: agent, `--reviewed`, key, MCP URL; then `status` (accepted brief, no live run), `config` (app → repo), the `claude` binary; only then the worktree. Every refusal before the worktree leaves nothing behind.
- Fail closed: a service that cannot answer `status` or `config` refuses the start (no item check, no start). `needsYou` failing only prints "unknown".
- Live run = `ACTIVE_RUN_STATES` (`queued`, `running`, `waiting`) on the run or on the item row; the launcher calls no mutating action and stops nothing.
- Accepted brief = the latest brief's `status === 'accepted'` (a newer draft over an accepted one refuses: safer).
- The checkout must be the item's app: raw `remote.origin.url` (not the `insteadOf`-rewritten URL) must name the app's GitHub repo, case-insensitively; other hosts are refused.
- Worktree path is `<parent of the main worktree>/<repo name>-<key>` (repo name from the applied config, not the folder name, so it works from a linked worktree too).
- Default branch from `refs/remotes/origin/HEAD`, else `git ls-remote --symref origin HEAD`, else refuse with the `git remote set-head` fix. It is fetched first; a failed fetch warns and uses the last fetched copy.
- Branch reuse: local `session/<key>` → that; else `origin/session/<key>` (tracked) → that; else new from `origin/<default>` with `--no-track` (so a bare `git push` never targets the default branch).
- `factory/**` guard on every branch the launcher touches: the default branch, the session branch, an existing worktree at the target path, and the session branch's configured upstream. Refusal text says takeover arrives in v0.2. A run's `factory/**` branch on the item is printed as "not opened".
- `--reviewed <commit>` (full-design takeover flag) is accepted as an option and always refused (`takeover-v0.2`).
- Never touches a folder it did not make: an existing non-worktree folder at the target, a worktree there on another branch, or `session/<key>` checked out elsewhere → `worktree-conflict`.
- The launcher's git calls run with `core.hooksPath=/dev/null`, `core.fsmonitor=false`, `GIT_TERMINAL_PROMPT=0` and without git location variables: creating the worktree runs no repository code.
- `claude` is resolved on PATH skipping relative entries (`.`, empty), so a binary planted in a worktree never starts; it must be an executable regular file.
- Child argv is exactly `LAUNCHER_FLAGS` with their files (no `-p`, no permission or model flag). Child env = host env minus `CLAUDE_CLEAR_LIST`; names printed (which were set), values never.
- `--keep-key` (model access) is not offered in v0.1: safer default; add later as an option.
- Session token: `deriveSessionToken` with a 12-hour lifetime (configurable, ≤ 24 h). It sits only in the 0600 `mcp.json` in a private 0700 `mkdtemp` folder under the OS temp dir (never in the worktree), removed when `claude` exits.
- Kit text is written to a 0600 file beside it; the brief is never fetched into any file, argv or environment (the launcher prints only the masked title to the terminal).
- While `claude` runs, the launcher ignores SIGINT (Ctrl-C belongs to the agent) and forwards SIGTERM/SIGHUP.
- Agents other than `claude` are refused (`unsupported-agent`), per plan §10.
- Tests do not use `@asf/seams/fakes` (dependency-cruiser keeps launcher on `api` only, tests included); they write their own fake `claude` that records argv, env, cwd and the two files.
