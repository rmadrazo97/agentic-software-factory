# mise-en-place docs: "Coding agents", "AI assistants (MCP)", "Monorepo tasks", "Workspace project graph" and "Lockfile (mise.lock)"

> **Source record**
> - **ID:** S-239
> - **Author / org:** mise project (Jeff Dickey and contributors), jdx/mise
> - **Type:** platform/repository: open-source tool documentation (folder: `platforms/`)
> - **Date:** living documentation, undated; current as retrieved (read from the `main` branch)
> - **URL:** https://mise.jdx.dev/agents.html ; https://mise.jdx.dev/mcp.html ; https://mise.jdx.dev/tasks/monorepo.html ; https://mise.jdx.dev/tasks/workspace-graph.html ; https://mise.jdx.dev/dev-tools/mise-lock.html (source read from https://github.com/jdx/mise `docs/`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ `agents.md`, `mcp.md` (to the safe-mode section) and `tasks/monorepo.md` read in full; `tasks/workspace-graph.md` read for setup, providers and affected tasks; `dev-tools/mise-lock.md` read for its intro. Not read: the full task configuration reference, remote cache, backends
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (MIT license)

## Summary
mise is a polyglot CLI that, from one `mise.toml`, installs a project's tools at pinned versions (its home page claims 1,000+ tools), sets its environment variables, and runs its tasks, switching automatically per directory. Three parts make it directly useful to a multi-app, stack-agnostic factory. First, a documented **coding-agent integration**: a Claude Code `SessionStart` hook that runs `mise hook-env` before every agent command, so the agent gets each project's tools and env as it moves between directories and worktrees. Second, a **monorepo mode** with Bazel-style task addresses (`//projects/frontend:build`, `//...:test`) where each task runs with the tools and environment of the project that defines it, and cross-project `depends`. Third, a **workspace project graph** inferred from Cargo, uv, Go, Gradle and Node manifests, used to run tasks only in **affected** projects. `mise mcp` exposes tools, tasks, env and config to an assistant over MCP, with trust rules, and `mise.lock` pins tool versions with checksums.

## Detailed notes

### Coding agents (agents.md)
- Problem: agents run each command in a non-interactive shell, where `mise activate` in `.bashrc`/`.zshrc` never runs, so the agent lacks the project's tools and `[env]` unless it wraps every command in `mise x --` (noisy, agents forget) or uses shims (which fail with "No version is set for shim" when the directory's config does not select the tool).
- mise has no separate "agent activation"; `mise hook-env` (what `activate` runs before each prompt) works without a prompt.
- **Claude Code recipe:** a `SessionStart` hook appends `eval "$(mise hook-env -s bash)"` to the file named by `$CLAUDE_ENV_FILE`, which Claude Code sources before each Bash command. It follows `cd` between commands (entering a subproject gives its tools; leaving removes them), but not mid-command. When nothing changed, it prints nothing and costs milliseconds. Alternative: write `mise env` once for a fixed session environment.
- mise does not auto-install missing tools here; run `mise install` first. Untrusted configs are not loaded.
- **Codex:** uses the login shell, so shims in the login profile; weaker (env vars only reach the launched tool), and explicitly "not tested here the way the Claude Code hook has".
- Other agents: anything that sources a file before each command can use the same line; a one-time command at session start is not enough.
- **Worktrees:** `hook-env` reads the config of whichever directory the command runs in, so no per-worktree setup; installed tools live in mise's data dir, so a new worktree does not reinstall.
- **Agent detection:** mise recognises agents from env vars such as `CLAUDECODE`, `CODEX_SANDBOX` or vendor-neutral `AI_AGENT`, and then only changes output (appended progress lines as in CI, no truncation, no hints), not tools.

### MCP server (mcp.md)
- `mise mcp` is a local stdio MCP server that lets an assistant read the project's tools, tasks, env vars and config files, and run tasks (`run_task`) or install tools (`install_tool`). Configure with `mise --cd /abs/project mcp`.
- **Security:** reading `mise://env` evaluates config and can return secrets; reads follow mise's trust rules and cannot show the trust prompt; `run_task` and `install_tool` refuse untrusted projects and list the `mise trust` commands to run after review; `run_task` takes a task name, not a script path; `install_tool` refuses tool options because some (e.g. `postinstall`) are commands; `run_task` runs without stdin and with `MISE_YES=1`, so approval belongs in the client's tool settings. `MISE_SAFE=1` gives a read-only safe mode for untrusted projects.

### Monorepo tasks (tasks/monorepo.md)
- Root `mise.toml` sets `monorepo_root = true` and `[monorepo].config_roots = ["projects/frontend", "services/*", …]` (explicit list or one-level globs; `**`, absolute paths and `..` are ignored). Automatic filesystem discovery is **deprecated**; some commands fail without `config_roots`.
- Each config root has its own `mise.toml` with its own tools, env and tasks; root `[tools]` are inherited.
- **Task addresses:** `//projects/frontend:build` (absolute from the monorepo root), `:build` (nearest enclosing config root), bare `build` inside a root behaves like `:build`.
- **Wildcards (Bazel/Buck2 convention):** `//...:test` (every project), `//projects/...:build`, `//.../frontend:build`; `*` within one `:` group and `**` across groups in the task-name part.
- `[monorepo.path_aliases]` gives short names to deep roots.
- **Cross-project dependencies:** `depends = ["//libs/shared:build", ":lint"]`; the dependency runs with the tools and environment of `libs/shared`.
- **Trust:** trusting the root trusts every config below it in normal mode; in paranoid mode each config must be trusted separately.

### Workspace project graph (tasks/workspace-graph.md)
- mise reads ecosystem workspace manifests to learn which projects exist and how they depend on each other, separately from config roots; a project need not have a `mise.toml` to appear.
- Providers: **Cargo** (`[workspace]` in root `Cargo.toml`; edges from `path` deps), **uv** (`[tool.uv.workspace]`; edges from workspace/path sources), **Go** (`use` in `go.work`; no edges, add via overrides), **Gradle** (`include` in `settings.gradle(.kts)`; edges from `project(":x")`), **Node.js** (`pnpm-workspace.yaml` or `workspaces`; edges from deps naming a workspace package). Project IDs come from ecosystem metadata (e.g. `cargo:<name>`, `node:<name>`), not directories, so moving a project keeps its ID. Manifests are parsed directly; the ecosystem tools need not be installed.
- `mise tasks graph` (with `--explain` for provenance per project, edge and task field, and `--json`) shows what was inferred.
- **Affected tasks:** `mise run --affected build` runs a task only in projects changed by a commit range (or uncommitted/untracked edits) and in projects that depend on them; `--affected-explain --dry-run` and `--affected-json` show why; `--affected-base origin/main --affected-head HEAD` sets the range.

### Lockfile (dev-tools/mise-lock.md)
- `mise.lock` records the exact versions `mise.toml` resolved to, with URLs and checksums where available; `mise lock` writes it, `mise install --locked` installs exactly it; `mise lock --bump node` moves a tool forward. It covers tools only; app lockfiles (`package-lock.json`, `uv.lock`) stay.

## Key quotes
1. "A coding agent such as Claude Code or Codex runs each command in a non-interactive shell." (Coding agents)
2. "mise has no separate activation for agents." (Coding agents)
3. "`//libs/shared:build` runs with the tools and environment of `libs/shared` before the frontend's `build`." (Monorepo tasks, Depend on tasks in other projects)
4. "Project IDs come from ecosystem metadata, not from directories, so moving a project does not change its ID." (Workspace project graph, Providers)
5. "`run_task` runs the project's commands with your account's access" (AI assistants (MCP), Security)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Skills documenting build commands help only marginally; agents need a single agent-facing CLI (S-155, Cursor) | mise is a generic version of that CLI: one entry point (`mise run //app:test`) with per-project tools and env, plus an agent-specific activation recipe | ✅ consistent (different implementation) |
| Our factory-as-code spec pins packs with a lockfile (S-209, S-214) | mise applies the same manifest + lock split to developer tools (`mise.toml` + `mise.lock`, `install --locked`) | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** `mise tasks graph --explain --json` is a ready-made, provenance-carrying inventory of a monorepo's projects and their dependency edges, built only from manifests (no toolchains needed). An onboarding skill can run it (or reimplement the same provider rules) to produce the app map, then propose `config_roots` and per-app tasks (`build`, `test`, `lint`, `dev`) as a PR.
- **(b) Declaring stacks and apps as code.** The `//path:task` address is a good, stack-neutral way for factory agents and policies to name "run the tests of app X" without knowing the language; a future `apps:` section (or App kind) in `.factory/` could reference `//services/api` roots and standard task names instead of raw shell commands. `mise.lock` fits our manifest-plus-lock rule for toolchains.
- **(c) Sharing context across apps.** Cross-project `depends` and `--affected` give the factory a cheap, deterministic way to decide which apps a change touches and which apps' tests must run; this is a better basis for multi-app verification than asking a model.
- **(d) Staying stack-agnostic.** The factory needs to know only "run task `test` in root R"; each root's own tools and env are resolved by mise. The `SessionStart` hook pattern (and worktree independence) solves the concrete problem that agent shells do not load per-project toolchains.
- **Guardrail note:** mise's trust model (untrusted config not loaded, MCP refuses to run untrusted tasks, paranoid mode) matches our "guardrails from the protected branch" rule: the factory should trust task definitions from the default branch, not from the PR being worked on.
