# Claude Code: set up a monorepo or large codebase (layered CLAUDE.md, claudeMdExcludes, sparse worktrees, additional directories, per-directory skills) and how memory files load

> **Source record**
> - **ID:** S-230
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://code.claude.com/docs/en/large-codebases (+ https://code.claude.com/docs/en/memory)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the large-codebases page; 🟡 the memory page was read for the sections on imports, loading from additional directories, subdirectory loading, `claudeMdExcludes`, AGENTS.md handling and auto memory scope (other sections skimmed).
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted documentation), short quotes

## Summary
Anthropic's guide for large codebases treats context as something to *scope*, not to pile on: a root `CLAUDE.md` with repo-wide rules plus per-directory files loaded only when work touches that area; exclusions for other teams' files; `Read` deny rules for generated and vendored code; a language-server plugin instead of grep scans; sparse-checkout worktrees; and explicit grants for sibling packages or separately checked-out repositories (`additionalDirectories` / `--add-dir`). When per-directory files stop scaling, it recommends moving conventions into skills, versioned plugins owned by a platform team, and an MCP server over an existing code search or RAG index. For cross-package changes it advises doing the whole change in one session and planning first, because the plan file survives context compaction. The page is a concrete reference for how a single agent session spans several apps without loading all of their context.

## Detailed notes

### Where to start the agent
- Starting at the repo root gives access to every file but loads only the root `CLAUDE.md` at launch (subdirectory files on demand). Starting in a subdirectory limits access to that subtree and loads that directory's file plus all ancestors. Project settings (`.claude/settings.json`) are *not* inherited from parents, unlike `CLAUDE.md`.

### Layering instructions
- Two-level split: root file for standards everywhere (commit conventions, codegen rules), per-subsystem/per-package files for that stack. Each directory's owner maintains its file; edits reviewed in PRs; revisit after major model releases; optionally a `Stop` hook that proposes `CLAUDE.md` updates from the session transcript.
- Per-directory `CLAUDE.md` (lives with the code, owner-maintained) vs path-scoped rules in a central `.claude/rules/` with `paths:` globs (all conventions in one place).
- `claudeMdExcludes` (glob on absolute paths, merges across user/project/local/managed scopes) skips files for packages you never touch; a managed (org) `CLAUDE.md` can't be excluded.
- Memory page: `@path` imports, relative to the importing file, max depth four hops; imports outside the working directory need a one-time approval; imports don't reduce context cost. Claude Code reads `AGENTS.md` as project instructions (from v2.1.277). Auto memory is per git repository, shared across worktrees, machine-local.

### Reducing what is read
- `.gitignore` respected by search; `permissions.deny` `Read(...)` rules for checked-in generated/vendored code (team-wide in committed settings, personal in local settings, enforced in managed settings). Deny rules cover built-in tools and recognized Bash file commands, not arbitrary subprocesses.
- Code-intelligence plugins connect a language server (definitions, references, type errors) instead of scanning files; enable per repo via `enabledPlugins`.

### Worktrees and access across packages/repos
- `worktree.sparsePaths` checks out only listed directories (plus root files) for new worktrees, including subagent worktrees; `symlinkDirectories` shares `node_modules`.
- `permissions.additionalDirectories` (committed) or `--add-dir` / `/add-dir` (runtime) grant read/edit access to siblings or **separately checked-out repositories**.
- Loading differs: `additionalDirectories` never loads that directory's `CLAUDE.md`, rules or skills; `--add-dir` loads its skills, and its `CLAUDE.md`/rules only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` (its `AGENTS.md` does not load).

### Per-directory skills and centralization
- Skills under `<dir>/.claude/skills/` load on demand; `paths` frontmatter scopes a root skill by glob. Too many skills truncate descriptions, so keep them short. Skills shared across repos should be a **plugin** (namespaced `plugin:skill`, versioned by a platform team). Telemetry (`skill_activated` events) shows unused skills.
- "Centralize conventions when layering stops scaling": skills, plugins installed through managed settings, and MCP servers exposing an existing code search/RAG index. A `SessionStart` hook can map the launch directory to the right plugin.

### Changes spanning packages
- Give Claude the whole change (shared edit + call sites) in one session so decisions stay consistent; plan first in plan mode, since the plan file is re-injected after compaction.

## Key quotes
1. "Claude Code works at any size, but as the codebase grows, the defaults tuned for smaller projects can fill the context window with instructions and file reads unrelated to the task" (intro)
2. "Each directory's owner typically maintains its file." (Layer CLAUDE.md files by directory)
3. "The same mechanism grants access to a separately checked-out repository." (Grant access across packages or repositories)
4. "When shared skills need their own version history or must work across repositories, package them as a plugin instead." (Keep skills discoverable)
5. "Claude Code re-injects the plan file after each compaction, so the plan survives where conversation history may not" (Scope and plan changes that span packages)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Processes live in skills; manifests stay thin (ADR-0003, F-007, F-008) | Anthropic itself recommends moving conventions out of always-loaded files into on-demand skills and versioned plugins | ✅ consistent |
| AGENTS.md as the cross-tool map (S-020) | Claude Code now reads `AGENTS.md` directly; `@AGENTS.md` import remains the fallback | ✅ consistent |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** the onboarding skill's output can be exactly this layout: a lean root instructions file, one per app/subsystem owned by that app's CODEOWNERS, deny rules for generated/vendored paths, and a language-server plugin per detected language. "Start the agent in the app directory" is a cheap, harness-level way to scope context.
- **(b) Declaring stacks and apps as code:** a `.factory/` app list could compile to harness settings: `sparsePaths` per app, `additionalDirectories` for declared dependencies (e.g. `web` depends on `api` and `shared`), deny globs. The manifest says *which apps relate*; the runner translates it to the harness's own settings.
- **(c) Sharing context across apps:** shared conventions as a pack/plugin (our Pack kind already matches); org-wide code search exposed as an MCP tool listed in Agent `tools`. Note the trap: granting file access to a sibling repo does not automatically bring its instructions; the factory must decide explicitly whether a dependency's instructions and skills load.
- **(d) Stack-agnostic:** stack knowledge sits in per-directory files and skills; the factory layer only scopes and routes.
- **Fit with `.factory/`:** a cross-app change should run as one session with a written plan file (survives compaction), which our intake/plan skill can require.
