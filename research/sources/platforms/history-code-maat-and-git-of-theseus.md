# Code Maat (adamtornhill/code-maat) README (+ git-of-theseus README)

> **Source record**
> - **ID:** S-247
> - **Author / org:** Adam Tornhill (Code Maat); Erik Bernhardsson (git-of-theseus)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** living READMEs; last commits read: code-maat 2025-07-03, git-of-theseus 2023-11-25
> - **URL:** https://github.com/adamtornhill/code-maat ; https://github.com/erikbern/git-of-theseus (both cloned shallow and READMEs read; code-maat `src/code_maat/app/app.clj` grepped for the analysis list)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both READMEs). Tools were not run.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (code-maat: GPL-3.0; git-of-theseus: Apache-2.0)

## Summary
Code Maat is Adam Tornhill's open-source command-line tool for **mining version-control logs**, written for his books *Your Code as a Crime Scene* and *Software Design X-Rays*; its analyses later grew into the commercial product CodeScene (S-248). It reads a plain `git log --numstat` export (also hg, svn, Perforce, TFS) and outputs CSV tables: authors per module, **logical (change) coupling**, churn, ownership, code age, communication needs, commit-message word frequency. The README's core claim is that history holds technical, social and organisational information that no snapshot of the code has. git-of-theseus is a smaller Python tool that analyses how much code from each year (cohort) and each author survives over time, and estimates line-survival curves.

## Detailed notes

### Why mine history (Code Maat)
- Large systems should be understood through their evolution. VCS data mixes technical, social and organisational information along time, revealing how people actually interact with the code: early warnings of design problems and bottlenecks, and suggested modularities based on real change patterns.
- The README admits the limits: metrics are heuristics, and ownership and churn metrics share the same biases.

### Input and scoping
- Input is a log file produced by the VCS itself. For git, two formats: a legacy `--pretty=format:'[%h] %aN %ad %s' --numstat` one, and the recommended `git2` format: `git log --all --numstat --date=short --pretty=format:'--%h--%ad--%aN' --no-renames --after=YYYY-MM-DD`.
- **Pick a period of interest** (`--after=`): old data about problems already fixed should not distort the current picture.
- **Exclude noise** such as vendored or third-party code with git pathspecs (`-- . ":(exclude)vendor/*"`).
- Everything runs in memory, so large logs need a sensible start date; the JVM needs a larger heap (`-Xmx4g`).

### Analyses (the `-a` option)
- `summary`: commits, entities, entities changed, authors; a first overview.
- `authors` (default): number of distinct authors and revisions per module. More authors means more communication cost; together these "serve as predictors of defects and quality issues".
- `coupling` (logical coupling): pairs of modules that change in the same commits, with a degree (0–100%) and average revisions. Example reading: a 78% degree means a 78% chance the coupled file must change too. Unexpected coupling is a refactoring candidate. Defaults filter noise: minimum 5 revisions, minimum 5 shared revisions, minimum 30% coupling, and change sets of more than 30 modules are ignored (large sweeping commits would otherwise couple everything).
- `soc` (sum of coupling), `communication` (developers who share entities and so need to coordinate), `fragmentation`, `main-dev`, `main-dev-by-revs`, `refactoring-main-dev`.
- `age`: months since each module last changed. Stable code is good; code that never stabilises must be kept in working memory for the life of the system.
- Churn: `abs-churn` (lines added/deleted per date, to see trends), `author-churn` (explicitly **not** for performance evaluation), `entity-churn` (pre-release churn of a module predicts post-release defects; relative churn may be better, but Code Maat uses absolute for simplicity).
- Ownership: `entity-ownership` (lines added/deleted per author per module) and `entity-effort` (revisions per author per module), to find the right person to talk to about a module or a refactoring.
- `messages`: word frequency over commit messages matching a regex (`-e`), e.g. to count bug-fix commits.
- `--temporal-period`: treat all commits from one day as one logical change (catches coupling split across commits).
- `-g` **architectural grouping**: a file of `regex => logical_group_name` lines maps files to components, so hotspots, coupling and knowledge metrics run at the level of subsystems or services.
- `identity` outputs the parsed log for other tools.
- No visualisation is built in: CodeScene, the books, MetricsTreeMap or a spreadsheet are suggested.

### git-of-theseus
- `git-of-theseus-analyze <repo>` writes `cohorts.json` (lines by the year they were added), `authors.json`, `exts.json` and `survival.json`; plotting scripts make stack plots and survival curves.
- The survival curve shows the percentage of lines from a commit still present after *x* years, estimated with Kaplan-Meier, optionally with an exponential fit; multiple repos can be compared.
- Author statistics need a `.mailmap` to merge duplicate identities; the README shows a `git log` one-liner to list author/email pairs.
- It points to Hercules (src-d) as a faster tool doing a similar analysis.

## Key quotes
1. "The history of our system provides us with data we cannot derive from a single snapshot of the source code." (Code Maat, "The ideas behind Code Maat")
2. "Modules that are logically coupled have a hidden, implicit dependency between them" (Code Maat, "Mining logical coupling")
3. "The pre-release churn of a module is a good predictor of its number of post-release defects." (Code Maat, "Churn by entity")
4. "they're both heuristics and no absolute truths." (Code Maat, "Ownership patterns")
5. "percentage of lines in a commit that are still present after x years" (git-of-theseus, "Some pics")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding step 2b: "hotspots = churn × complexity, files that always change together … ownership, bus factor" (docs/onboarding §1) | Code Maat computes churn, logical coupling, authors and ownership from `git log` alone; it does **not** compute complexity (that is combined in CodeScene, S-248, or by adding a size/complexity measure) | ⚠️ coupling and ownership confirmed; the "× complexity" half needs a second input |

## Relevance to our framework
- **(a)–(d) in brief:** (a) a deterministic history pass in onboarding step 2b; (b) the `apps` map and area paths become Code Maat's architectural grouping file, so no extra declaration is needed; (c) one coupling analysis over all app repos (via ticket IDs, S-248) shows which apps change together; (d) git-only, language-independent.
- **What the onboarding history step should compute (deterministically, no model):** export one `git2`-format log per app (scoped by `--after`, with vendored/generated paths excluded using the detectors' output from step 1), then compute: change frequency and churn per file; logical coupling pairs with Code Maat's noise filters (min revisions, min shared revisions, ignore huge change sets); authors and main developer per file; code age; and a cohort/survival summary. Map files to apps and areas with a `-g`-style grouping generated from the `apps` map, so every metric also exists per app and per area.
- **Feeding policy:** files with high change frequency plus a complexity proxy become hotspot candidates for `Policy.areas` with a stricter `maxTier`; strong coupling pairs become a "review together" rule (a change to one without the other is flagged); modules with one main developer become candidates for a required second reviewer.
- **Feeding context and skills:** a generated `history` facts file under `.factory/context/generated/` (CSV/JSON, never hand-edited) that agents can query: "who changed this last and most", "what usually changes with this file". Coupling is cheap, high-value context for an agent that is about to edit one side of a hidden dependency.
- **Stack-agnostic:** everything here needs only git, not a parser, so it works for any language and for config, SQL or infrastructure files that code-intelligence tools ignore.
- **Cautions to carry over:** identity merging (`.mailmap`), the period of interest, excluding generated code, and never using author churn to judge people. These belong in the history-analysis skill's instructions, and the report should say what was excluded.
- **Fit with `.factory/`:** a `core:history-analysis` skill in a core pack that runs a pinned, sandboxed analyser; no new manifest kind. Thresholds (min revisions, coupling %) are skill defaults, not Policy fields.
