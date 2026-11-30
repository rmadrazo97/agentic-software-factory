# Meet the Workflows: Continuous Simplicity + Continuous Refactoring (Peli's Agent Factory, GitHub Agentic Workflows), with the `code-simplifier` and `duplicate-code-detector` workflow files

> **Source record**
> - **ID:** S-405
> - **Author / org:** Don Syme, Peli de Halleux, Mara Kiefer (GitHub Next, GitHub Agentic Workflows blog); workflow files in `githubnext/agentics` (GitHub)
> - **Type:** article (two posts of a 19-part project blog series), plus two workflow definition files from the repository
> - **Date:** both posts 2026-01-13; workflow files read at `main` on retrieval
> - **URL:** https://github.github.com/gh-aw/blog/2026-01-13-meet-the-workflows-continuous-simplicity/ · https://github.github.com/gh-aw/blog/2026-01-13-meet-the-workflows-continuous-refactoring/ · https://github.com/githubnext/agentics/blob/main/workflows/code-simplifier.md · https://github.com/githubnext/agentics/blob/main/workflows/duplicate-code-detector.md
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both posts; frontmatter and prompt of `code-simplifier.md`; frontmatter of `duplicate-code-detector.md`). Not read: the other 17 posts in the series, and the `semantic-function-refactor` and `daily-file-diet` workflow files.
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only for the blog posts (copyrighted); the `agentics` repository is MIT-licensed, but we keep notes and short quotes only

## Summary
GitHub Next runs a fleet of scheduled agentic workflows on its own `gh-aw` repository ("Peli's Agent Factory") and reports per-workflow merge rates. Four of them do continuous cleanup: a daily **Code Simplifier** that opens a PR simplifying code changed in the last 24 hours; a **Duplicate Code Detector** that files at most 3 issues per run using Serena semantic analysis; a **Semantic Function Refactor** that finds misplaced functions and files refactoring issues; and a **Large File Simplifier** ("Daily File Diet") that files at most one issue a day for the largest file. Issue-producing workflows hand off to downstream coding agents, and reported merge rates are 79% to 83%. The workflow files show how output is kept small and bounded: read-only permissions, writes only through declared "safe outputs" with title prefixes, labels, per-run maximums, expiry, skip-if-already-open, and protected files turning a PR into an issue. These are self-reported numbers on one repository, not an independent evaluation.

## Detailed notes

### Continuous Simplicity post
- Framing: code quality is "a continuous practice"; cleanup agents "trail behind" feature work. Positioned as especially valuable when AI makes code faster to write.
- **Automatic Code Simplifier:** runs daily on recently modified code; proposals include extracting repeated logic, early returns instead of nested ifs, simpler boolean expressions, standard-library functions instead of custom ones, consolidated error handling. Reported: 6 PRs, 5 merged (83%), described as a recent addition.
- **Duplicate Code Detector:** "road-tested" semantic analysis (Serena, compiler-resolved symbols) plus agentic reasoning. Looks at recent commits, filters out tests, workflows and non-code files. Files an issue only for significant duplication: more than 10 lines or 3+ locations. Issues use a `[duplicate-code]` prefix, at most 3 per run, with file references, snippets and a suggested refactoring. Reported: 76 merged PRs out of 96 proposed (79%) "in our extended use".
- Claimed shift: from periodic "cleanup sprints" to agents that clean up after people every day.

### Continuous Refactoring post
- **Semantic Function Refactor:** collects all function names from non-test Go files algorithmically, groups them semantically with the agent, flags outliers that do not fit their file ("one file per feature"), checks duplicates with Serena, and files issues. **Closes existing open `[refactor]` issues before creating new ones**, so recommendations stay current and do not pile up. Reported: 99 refactoring issues led, through downstream agents, to 112 merged PRs out of 142 proposed (79%). Example: a 928-line file split down to 133 lines.
- **Large File Simplifier ("Daily File Diet"):** weekdays; picks only the single largest Go file over a threshold and files **at most one issue**, skipping if an open `[file-diet]` issue already exists. Reported: 37 issues, 26 merged PRs out of 33 proposed (79%).
- Pattern called "causal chains": an analysis workflow files issues; separate coding agents turn issues into PRs.

### `code-simplifier.md` (workflow file)
- Trigger: `schedule: daily`, with `skip-if-match` on any open PR whose title contains `[code-simplifier]`, so there is never more than one open simplifier PR.
- `permissions: read-all`; network limited to listed ecosystems; 30-minute timeout.
- `safe-outputs.create-pull-request`: title prefix, labels (`refactoring`, `code-quality`, `automation`), `expires: 1d`, and `protected-files: fallback-to-issue` (if the change touches protected files it becomes an issue instead of a PR).
- Prompt phases: find files changed in the last 24 hours (exit with a "nothing to process" message if none; exclude tests, lock files, generated and vendored code); read the repo's style docs; simplify under explicit rules (never change behaviour; prefer clarity over brevity; avoid nested ternaries; do not over-simplify or remove helpful abstractions); run tests, linters and build, reverting changes that break them; open a PR only if changes were made and all checks pass, with a fixed description template (files, improvements, source PRs/commits, test results, review focus).

### `duplicate-code-detector.md` (workflow file)
- Daily plus manual trigger; read-only permissions; 15-minute timeout.
- `safe-outputs.create-issue`: `max: 3`, `expires: 2d`, title prefix, labels, `group: true`, assigned to Copilot (the downstream coding agent).

## Key quotes
1. "code quality is not a destination, it's a continuous practice." (Continuous Simplicity)
2. "It creates issues with the [duplicate-code] prefix and limits itself to 3 issues per run, preventing overwhelm." (Continuous Simplicity)
3. "It closes existing open issues with the [refactor] prefix before creating new ones." (Continuous Refactoring)
4. "Instead of overwhelming developers with issues about every large file, it creates at most one issue, targeting the largest offender." (Continuous Refactoring)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-020 / F-006: recurring "garbage collection" agents open small refactoring PRs | GitHub Next runs daily cleanup agents with merge rates of 79% to 83% on its own repo | ✅ corroborated by a second, independent team (self-reported) |
| Agent requests: one raise per run, a scan is one batched item, caps and expiry [S-282] | Cleanup workflows cap output per run (3 issues, 1 issue, 1 open PR), expire outputs (1 to 2 days) and skip when one is already open | ✅ consistent; adds the "skip if an open one exists" and "close older before creating" rules |
| Agent requests invariant 2: fixes of agent-raised items never auto-merge | Simplifier PRs are opened directly (no accept step) but are merged by humans; no auto-merge is described | ⚠️ differs on the accept step only: gh-aw skips the human accept and relies on review at merge |

## Relevance to our framework
- **(a) Pattern:** **bounded scheduled cleanup**: each cleanup agent looks only at a narrow, recent slice (last 24 hours of changes, or the single worst file), emits at most one PR or a few issues per run, never opens a new one while its previous one is open, and lets stale output expire. Analysis and fixing are split: the scanner raises, a coding agent fixes.
- **(b) Lightest adoption:** ship one `core` cleanup skill with two modes, both on existing triggers. (1) "Tidy recent changes": a `schedule` run of the `sre` agent scoped to files merged in the last day, opening one PR only when tests, lint and build pass, skipped while its last PR is open. (2) "Scan" (duplication, oversized files, misplaced functions): the `raise` skill with its existing caps, one batched item per run and the dedupe key built from rule plus file and symbol. The service needs one rule we may already have in spirit: a scheduled skill does not start while its previous output is still open (a per-trigger WIP of 1).
- **(c) Values:** serves *protect human attention* (output capped per run and WIP of 1) and *safe by structure* (read-only agent, writes only through declared outputs, protected paths downgrade a PR to an issue, as in our design). Strains *protect human attention* if cleanup PRs land in the same queue as feature work without a share limit: a daily simplifier PR per app is a standing cost against `maxOpenPRs`, so the cleanup share of the review budget should be explicit (see S-406). The 79% to 83% merge rates are a usable starting bar for F-006 shadow-mode promotion.
