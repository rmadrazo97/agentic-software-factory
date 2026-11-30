# skills: the CLI for the open agent skills ecosystem (`npx skills`, skills.sh, `skills-lock.json`)

> **Source record**
> - **ID:** S-211
> - **Author / org:** Vercel Labs (`vercel-labs/skills`)
> - **Type:** platform/repository
> - **Date:** unknown (repository HEAD commit 2026-11-27)
> - **URL:** https://github.com/vercel-labs/skills (README.md, docs/commands.md, docs/api.md, src/local-lock.ts); directory at https://skills.sh
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README and the CLI reference (add, sync, install/restore sections) read in full from a shallow clone; lock-entry type read from source; docs/agents.md, docs/creating-skills.md and the skills.sh site not read
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (MIT-licensed repository; short excerpts and a few field names reproduced)

## Summary
`npx skills` installs Agent Skills (S-210) from GitHub/GitLab/Azure/any git URL, a direct download, an npm package or a local path into `.agents/skills/<name>` and links them into each detected coding agent's skill directory (README lists OpenCode, Claude Code, Codex, Cursor "and 75 more"). Installs are recorded in a project **`skills-lock.json`** (version 2) with source, ref, the exact **commit**, and a **`computedHash`** over the installed files, so `install --frozen-lockfile` can restore byte-identical skills and `list`/`check` can detect local modification. An experimental `skills` array in `package.json` lets npm packages ship skills and "skill packs", with deterministic conflict rules. It is the closest existing thing to a package manager + lockfile for skills.

## Detailed notes

### Sources and pinning
- Source formats: `owner/repo`, `owner/repo@v1.2.3` (**pin a release tag or full commit**), full GitHub URL or tree path to one skill, GitLab, Azure Repos, any git URL (SSH/HTTPS), direct `SKILL.md`/archive URL, local path.
- Install scope: project by default; `-g` for user-wide. `--copy` copies instead of symlinking. `--rename` installs one skill under a new name (rewrites `name` in `SKILL.md`; lock remembers original `skillName`).
- Private repos use existing git credentials, then `gh`, then SSH; the CLI says it does not read the stored GitHub CLI credential.

### `skills-lock.json`
- Top level: `version` (current 2) and `skills` (map name -> entry). Entry fields (from `src/local-lock.ts`): `source`, `sourceUrl?`, `ref?`, `commit?`, `sourceType`, `skillPath?`, `skillName?`, `version?`, `via?`, `computedHash`, `subagents?`, `wellKnownDigest?`, `installMode?`.
- **Content hash algorithm** (documented with test vectors so other tools can recompute it): collect all files in the skill folder (excluding `metadata.json`, `.git`, `__pycache__`, `__pypackages__`; symlinks resolved, broken/escaping ones skipped); paths relative with `/`; CRLF->LF for text files; sort by UTF-8 bytes of path; feed `path NUL length NUL content` per file into one SHA-256; lowercase hex.
- For git sources the lock records the **commit**; `install` and `experimental_sync --frozen-lockfile` fetch that commit, not the moving ref, so a restore still matches the hash after upstream moves. `skills update` moves the commit forward. Requires hosts that allow fetch-by-SHA (GitHub, GitLab do).
- URLs with query strings or user-info (e.g. signed URLs) are **not recorded**, because the lock is usually committed and those parts often hold credentials.
- v1 locks are upgraded offline; entries whose files no longer match get an empty hash and `--frozen-lockfile` fails until re-fetched ("nothing trusted to check it against").
- `skills list` marks project skills `modified` (hash mismatch), `untracked` (no lock entry) or `Missing`; `skills check` exits 1 when a skill has local changes.

### npm-shipped skills and skill packs (experimental)
- `skills experimental_sync` discovers `SKILL.md`, `skills/<name>/SKILL.md` or `dist/skills/<name>/SKILL.md` in installed npm dependencies and links them into `.agents/skills/` (and e.g. `.claude/skills/`), so a skill updates with its package; can run from a `prepare` script.
- `package.json` can declare `"skills": ["npm:agent-browser", "vercel-labs/agent-skills@web-design-guidelines"]`; a package can publish this array as a shareable **skill pack**.
- Conflict rules, in order: a skill installed with `skills add` is never shadowed; a direct dependency beats a transitive one, and a shipped skill beats a git-requested one; two packages at the same level shipping the same name install **neither** (resolve with `--exclude <package>#<skill>`).
- `--frozen-lockfile` is the **default when `CI`/`GITHUB_ACTIONS` is set**; it fails (exit 1, no changes) if a packaged skill is missing from the lock, its content or package version differs, or a remote entry resolves to different content.

### Other
- `skills use <source>@<skill>` generates a prompt or launches an agent with a skill without installing.
- Telemetry is on by default; `DISABLE_TELEMETRY=1` / `DO_NOT_TRACK=1` disable telemetry "and security-audit requests".

## Key quotes
- "`skills-lock.json` (version 2) records a `computedHash` for each project skill." (README, Lock File Content Hash)
- "Pin a Git ref when you need reproducible remote content." (docs/commands.md, sync)
- "This is the default when a CI environment variable such as `CI` or `GITHUB_ACTIONS` is set" (docs/commands.md, about `--frozen-lockfile`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Skills can be installed and pinned like packages | Yes: tag/commit pins, commit + content hash in a committed lock, frozen restore in CI | ✅ confirmed (several features marked experimental) |

## Relevance to our framework
- **Lockfile design to copy:** one committed `factory.lock` (JSON or YAML, machine-written, never hand-edited) with per-entry `source`, `ref`, resolved `commit`, and a **content hash computed over the installed tree with a published algorithm** (path-sorted, newline-normalised SHA-256). That lets any tool, including our CI, verify installed skills/prompts without trusting the installer.
- **Frozen by default in CI:** our `factory install` should refuse to change the lock when `CI` is set; updates happen only via an explicit `factory update` that produces a reviewable lock diff (pair with CODEOWNERS, see S-215).
- **Conflict rules for overlays:** adopt the explicit ordering (explicit install > direct > transitive; same-level duplicates fail loudly) for skills/prompts pulled in by several packs.
- **Do not put credentials in the lock**; record only clean source URLs.
- **Interop:** our skill packs should be installable by `npx skills add <our-repo>@<tag>` as well as by our own CLI, since both target `.agents/skills/` (ADR-0003 "doors").
