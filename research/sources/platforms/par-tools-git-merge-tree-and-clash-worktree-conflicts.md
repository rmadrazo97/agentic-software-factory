# Conflict detection across parallel branches: `git merge-tree --write-tree` (Git documentation) and Clash (clash-sh/clash), a worktree-to-worktree conflict checker wired into Claude Code's `PreToolUse` hook

> **Source record**
> - **ID:** S-600
> - **Author / org:** Git project (git-scm.com docs); Clash contributors (clash-sh)
> - **Type:** platform documentation + repository
> - **Date:** Git docs living (read 2026-11-30); Clash last commit 2026-02-24
> - **URL:** https://git-scm.com/docs/git-merge-tree ; https://github.com/clash-sh/clash (README, LICENSE)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the Git page read through a summarising fetcher; the Clash README and licence read in full from a shallow clone (source not read). Other tools found in search (Grove, Braidkeep, conflict-check, mergelock) were not read and are not recorded.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (Git docs GPL-2.0 project docs, paraphrased; Clash MIT)

## Summary
Parallel worktrees stop agents from overwriting each other while they work, but conflicts still surface at merge time, after the work is done. Git itself provides the primitive to check earlier: **`git merge-tree --write-tree <branch1> <branch2>`** performs a real merge (same logic as `git merge`: three-way content merge, renames, directory/file conflicts, recursive bases) **without touching the working tree or index**, prints the resulting tree OID, and exits **0 for clean, 1 for conflicts**; `--name-only` lists conflicted files, `--quiet` exits early, `--stdin` checks many pairs in a batch. **Clash** (MIT, Rust) packages this for parallel agents: it discovers all worktrees, finds each pair's merge base, simulates the merge read-only, and reports a conflict matrix (`clash status [--json]`, `clash watch`); with one `PreToolUse` hook (`matcher: Write|Edit|MultiEdit`, `command: clash check`) every Claude Code file edit is checked against other worktrees first, and the user is prompted on a conflict.

## Detailed notes

### git merge-tree (Git docs)
- `--write-tree` mode: does the merge, writes no commits, does not read from or write to the working tree or index.
- Output: clean → one line, the top-level tree OID; conflicted → tree OID, "Conflicted file info" (`<mode> <object> <stage> <filename>`), "Informational messages" (CONFLICT notices).
- Exit status: 0 clean, 1 conflicts, other = could not complete; with `--stdin` both clean and conflicted return 0 and each record carries its own status.
- Options: `--name-only`, `--quiet` (early exit, avoids writing most objects), `--merge-base=<tree-ish>` (single base; incompatible with `--stdin`), `--stdin` (lines `[<base> -- ]<branch1> <branch2>`, implies `-z`), `--messages`, `--allow-unrelated-histories`, `-X`.
- Caution: check the exit status; do not infer cleanliness from an empty conflicted-file list. The page shows using `commit-tree` and `update-ref` to make the merge commit (plumbing for scripts). It does not state the Git version that introduced `--write-tree`.

### Clash (README)
- Problem statement: developers run "3-6+ agents simultaneously", each isolated in a worktree, which leaves agents blind to each other's changes; conflicts appear only at completion.
- Features: guard file writes via hooks; instant cross-worktree view; conflict matrix; watch mode; JSON output; integration via Claude Code plugin/hooks, CLAUDE.md instructions for agents without hooks, or JSON.
- Install: script, Homebrew, `cargo install clash-sh`; Claude Code plugin `clash@clash-sh`.
- How it works: `git merge-tree` via the gix library, three-way merges between worktree pairs, "100% read-only".
- Orchestrator use: `clash status --json | jq -e '.conflicts | length > 0'` → replan agent tasks; human teams can add it to a pre-merge hook.

## Key quotes
1. "performs a merge, but does not make any new commits and does not read from or write to either the working tree or index." (git-merge-tree docs, as returned by the fetcher)
2. "Clash detects merge conflicts between all worktree pairs during development" (Clash README)
3. "This is 100% read-only — your repository is never modified." (Clash README, How It Works)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: "27.67% of open agent PRs conflict with their base" [S-084]; collisions are a design problem | Git offers a read-only pairwise merge check; Clash runs it continuously across worktrees and before each agent edit | ✅ supports an early-warning mechanism |
| Brief: conflict detection across parallel branches as a mechanism | Exists as standard git plumbing plus thin OSS wrappers | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** *predict conflicts, don't discover them*: a read-only pairwise `merge-tree` check across all open branches, run on a schedule, at dispatch time, or before each edit.
- **(b) Lightest adoption:** a service-side check, no new component: when the factory starts a run or `factory start`, run `git merge-tree --write-tree --name-only` of the item branch against each open factory branch (`--stdin` batch) and attach the conflicting files to the brief ("item Y touches these files; coordinate or wait"). Clash stays an optional person-side hook in the lane C skill pack.
- **(c) Values:** pure *borrow proven parts* (git plumbing, no new format); serves *protect human attention* by preventing rework that would otherwise reach review; fits *safe by structure* only as information, since the forge's merge queue (S-127–S-129) remains the actual gate.
