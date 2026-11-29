# Claude Code docs: "How Claude remembers your project" (`/init`, CLAUDE.md/AGENTS.md loading, rules, imports) and "Set up Claude Code in a monorepo or large codebase"

> **Source record**
> - **ID:** S-222
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** unknown (living docs; current as retrieved)
> - **URL:** https://code.claude.com/docs/en/memory ; https://code.claude.com/docs/en/large-codebases (Markdown versions `.md` were read)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ large-codebases page read in full; 🟡 memory page read for the `/init`, loading, imports, rules, exclusions and AGENTS.md sections (auto-memory and troubleshooting sections skimmed)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
Claude Code bootstraps project context with `/init`, which analyses the codebase and writes a starting `CLAUDE.md` (build and test commands, conventions); if one exists it suggests improvements instead. An opt-in interactive flow (`CLAUDE_CODE_NEW_INIT=1`) explores with a subagent, asks follow-up questions, and proposes CLAUDE.md files, skills and hooks for review before writing. For large codebases, the guidance is to **scope** context rather than enlarge it: per-directory `CLAUDE.md` files that load on demand, path-scoped rules, `claudeMdExcludes` for other teams' and legacy areas, `Read` deny rules for generated and vendored code, language-server ("code intelligence") plugins instead of grep-and-read, sparse worktrees, `--add-dir` for sibling packages or repos, per-directory skills, and, when layering stops scaling, conventions centralised in versioned plugins or exposed through an existing code-search MCP server. Claude Code also reads `AGENTS.md` directly, so a repo set up for other agents needs no CLAUDE.md.

## Detailed notes

### Bootstrapping (`/init`, memory page)
- `/init` generates a starting CLAUDE.md from codebase analysis; refine it with instructions "Claude wouldn't discover on its own".
- With `CLAUDE_CODE_NEW_INIT=1`: asks which artifacts to set up (CLAUDE.md files, skills, hooks), explores via a subagent, fills gaps with questions, presents a reviewable proposal before writing. Choosing the personal option creates a gitignored `CLAUDE.local.md`.
- Guidance on content: facts needed every session (build commands, conventions, layout, "always do X"); multi-step procedures and area-specific notes belong in skills or path-scoped rules. Target under 200 lines per file; imports organise but do not reduce context cost.
- `/doctor prompt-audit` finds contradictions across CLAUDE.md, AGENTS.md, rules, skills, subagents.

### Loading model (memory page)
- Ancestor CLAUDE.md files load at launch; subdirectory CLAUDE.md files load on demand when Claude reads or edits a file there.
- `@path` imports (relative to the importing file, up to four hops); imports resolving outside the working directory require a one-time approval.
- `.claude/rules/*.md`, optionally with `paths:` globs, load only when matching files are touched; rules can be symlinked from a shared directory (external targets need approval).
- Managed (org-wide) CLAUDE.md cannot be excluded; CLAUDE.md is guidance, while enforcement belongs in settings (`permissions.deny`).
- AGENTS.md: read directly (recent versions); a `CLAUDE.md` containing `@AGENTS.md` keeps one shared file for all tools.

### Large codebases page: settings by goal
| Goal | Mechanism |
|---|---|
| Only the conventions for the code touched | Per-directory CLAUDE.md (root = repo-wide rules; one per package or subsystem, owned by that directory's owner) |
| Skip packages never worked in | `claudeMdExcludes` globs (e.g. `**/packages/legacy-*/**`) |
| Keep generated/vendored code out | `permissions.deny` `Read(./**/vendor/**/*)` etc.; `.gitignore` already excluded from search |
| Find definitions/callers without reading files | Code intelligence plugins (LSP) per language |
| Smaller worktrees | `worktree.sparsePaths` (+ `symlinkDirectories` for `node_modules`) |
| Work across packages or repos | `--add-dir` / `additionalDirectories` (only `--add-dir` loads that dir's skills; CLAUDE.md only with an env var) |
| Area-specific procedures | Per-directory `.claude/skills/`, or `paths:` frontmatter on skills |
| When layering stops scaling | Skills, versioned plugins owned by a platform team, MCP server over an existing code search/RAG index |
- **Where to start** matters: from the root, every file is reachable and subdirectory CLAUDE.md files load lazily; from a subdirectory, that file plus ancestors load and access is limited to the subtree. Project `.claude/settings.json` is not inherited from parents.
- **Keeping files fresh:** review CLAUDE.md edits in PRs; revisit after major model releases (delete workarounds for old model limits); a `Stop` hook can read the transcript and propose CLAUDE.md updates "while the gap it exposed is fresh".
- **Skill discoverability:** starting at the root can accumulate hundreds of skills; descriptions get truncated when there are many, so keep them short and keyword-first; use OpenTelemetry `skill_activated` events to find unused skills.
- **Unfamiliar areas:** a `SessionStart` hook can print which plugin that area's owners maintain.

## Key quotes
- "Refine from there with instructions Claude wouldn't discover on its own." (memory, `/init` tip)
- "Each directory's owner typically maintains its file." (large-codebases, Layer CLAUDE.md files)
- "If your organization already runs a code search or RAG index over the repository, expose it as an MCP tool so Claude queries it instead of reading files directly" (large-codebases, Centralize conventions)
- "CLAUDE.md instructions shape Claude's behavior but are not a hard enforcement layer." (memory)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior claims on `/init` or monorepo scoping in our records | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** onboarding = generate a first instruction file from analysis, then interview humans for what code cannot reveal, then propose (not write) CLAUDE.md/AGENTS.md, skills and hooks for review. Our onboarding skill should follow the same "explore → ask → propose PR" shape, and write `AGENTS.md` as the cross-tool file.
- **(b) Declaring stacks and apps as code:** the per-directory pattern (root rules + per-package file owned by the package owner) is the in-repo analogue of declaring apps: each app/package gets its own instruction file and skills next to its code, and `CODEOWNERS` routes review. Our `.factory/` could reference app roots rather than duplicate their conventions.
- **(c) Sharing context across apps:** `--add-dir` / `additionalDirectories` and symlinked shared rules show how one session reaches sibling apps or repos; for many apps, centralise shared conventions in a versioned plugin (our "pack") and expose an org-wide code index through MCP (`tools:` on an Agent).
- **(d) Stack-agnostic:** stack specifics stay in per-directory files and LSP plugins; the factory layer only decides scope (where to start, what to exclude, what to deny).
- **Fit with `.factory/`:** a Policy could carry `Read` deny patterns for generated/vendored code; Runner config could set sparse-checkout paths per lane; a freshness skill run from a Stop-hook-like step (or a scheduled lane) could propose instruction-file updates as PRs.
