# gitStream (LinearB): `.cm` workflow automations for safe-change approval, review-time estimates and risk-based approval counts

> **Source record**
> - **ID:** S-131
> - **Author / org:** LinearB (repository `linear-b/gitstream`)
> - **Type:** platform/repository (open-source docs and automation library)
> - **Date:** last commit in the cloned repository 2026-08-30; docs are living
> - **URL:** https://github.com/linear-b/gitstream (docs site https://docs.gitstream.cm/; files read: `docs/automation-actions.md`, `docs/filter-functions.md`, `docs/dry-run-mode.md`, `docs/managed-mode.md`, and `docs/downloads/automation-library/*.cm`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed (cloned with `git clone --depth 1`); the hosted gitStream service, whose ML review-time model and AI review run server-side, was not inspected
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes plus short excerpts (license: Apache-2.0, per the repository's LICENSE file)

## Summary
gitStream is a rules-as-code engine for PRs: YAML + Jinja2 `.cm` files in the repo (or an org-level `cm` repo) say "if these facts about the PR hold, run these actions". Its public automation library is a catalog of concrete auto-approval criteria in use: **safe changes** (formatting-only, docs-only, tests-only, images-only), **tiny changes** (one file, net one line), **team-scoped approvals** (docs changes by the tech-writers team), **scanner-gated approvals** (SonarCloud all-A ratings), **Dependabot** (approve minor, approve *and merge* patch), and **AI LGTM** (approve if its AI code review found no issues). In the other direction, **`set-required-approvals`** raises the human bar for large or sensitive PRs, using an ML **estimated review time**. Approvals by gitStream are re-evaluated and removed when the PR changes, and editing a `.cm` file triggers a dry run that comments what each automation *would* have done.

## Detailed notes

**Model**
- Automations: `if` (list of Jinja expressions, all must be true) → `run` (ordered actions). Optional `on` triggers (e.g. `pr_created`, `commit`). Custom expressions are defined under arbitrary keys (`is:`, `calc:`, `changes:`) and reused.
- Context: `files`, `source.diff.files`, `branch.diff.files_metadata` (additions/deletions), `pr.author`, `pr.author_teams`, `pr.description`, `repo` (contributors, blame/activity ranking), and outputs of earlier actions (`actions.<name>.outputs`).
- Actions include `approve`, `merge`, `add-label`, `add-comment`, `add-reviewers`, `set-required-approvals`, `require-reviewers`, `close`, `code-review` (AI), `send-slack-message`, `update-description`.
- `approve` is a *managed* action: "when a PR updates existing approval by gitStream is re-evaluated and removed if no longer applicable".
- `set-required-approvals` "blocks PR merge till the desired reviewers approve the PR" by failing gitStream's check, so gitStream must be a required status check.

**Auto-approval criteria in the library (examples)**
- `approve-safe-changes.cm`: if `is.formatting or is.docs or is.tests or is.image` → label `safe-change`, approve, comment why. Definitions: `formatting: {{ source.diff.files | isFormattingChange }}`, `docs: {{ files | allDocs }}`, `tests: {{ files | allTests }}`, `image: {{ files | allImages }}`.
- `isFormattingChange` minifies old and new source and compares (Prettier-supported languages; whitespace normalization otherwise): true only if every file diff is non-functional.
- `approve_tiny_changes.cm`: `files | length == 1` and `additions - deletions <= 1` → approve with label `single-line`.
- `approve_team_by_directory.cm`: every file under `docs/` **and** author in team `tech-writers` → approve.
- `approve_sonar_clean_code.cm`: SonarCloud bugs, code smells, vulnerabilities and hotspots all rated A, no duplication → approve.
- `approve_dependabot_minor.cm`: minor bumps → approve; patch bumps → approve **and merge**; both gated on branch name and author containing `dependabot`; bump type parsed from the PR description.
- `code-review` action: AI review returns `is_LGTM`; a second automation can `approve` when it is true (or `approve_on_LGTM: true`). Guidelines can be loaded from a repo file such as `REVIEW_RULES.md`; bot authors and `renovate/` branches are excluded in the examples.

**Raising the bar**
- `additional_review_for_large_pr.cm`: if `branch | estimatedReviewTime >= 30` and ≥10 files and some file under `src/` → `set-required-approvals: 2` plus a comment.
- `set-required-approvals` docs example: any file under `agent/` → 2 approvals.
- `estimatedReviewTime`: "Returns the estimated review time in minutes based on an ML model", computed from PR metadata and mainly additions/deletions per change type (code, data, configuration…); data files and CI pipeline YAML are excluded. `provide_estimated_time_to_review.cm` labels every PR "N min review", colored green < 5, yellow 5–19, red ≥ 20.

**Safety and rollout**
- Dry run: any PR that edits `.cm` files evaluates the automations against that PR's other changes without executing them and comments what would have happened, updated on each commit.
- Managed mode (no YAML) offers curated automations such as Dependabot minor/patch auto-approve.

## Key quotes
1. "This PR is considered a safe change and has been automatically approved." (comment text in `approve-safe-changes.cm`)
2. "Return `true` if all file diffs are validated as formatting changes." (`filter-functions.md`, isFormattingChange)
3. "Returns the estimated review time in minutes based on an ML model." (`filter-functions.md`, estimatedReviewTime)
4. "This action, once triggered, blocks PR merge till the desired reviewers approve the PR." (`automation-actions.md`, set-required-approvals)
5. "While in Dry Run mode, no automation changes actually take effect." (`dry-run-mode.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| I-011: "CI and path rules decide each change's tier" | gitStream tiers by change *content* (formatting-only, docs/tests/images-only, line count), author team, scanner results and an ML review-time estimate, not only paths | ✅ supported, broader signal set |
| I-006: observe mode before enforcement | Dry run on any `.cm` change is built in | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** start the factory's auto-approve tier from this *deterministic* catalog before trusting any model: non-functional changes proven by minify-and-compare, docs/tests/images-only, tiny diffs, owner-team changes to their own area, scanner-clean results. Use ML/LLM signals (review-time estimate, AI LGTM) to *raise* the bar (more approvals, more reviewers) sooner than to lower it. The "approve and explain why in a comment" pattern makes every automated approval auditable.
- **(b) Learning criteria:** `.cm` files are versioned in the repo and dry-run on change, so a criterion change is a reviewed PR with a preview of its effect, the same pattern as observe mode. Managed approvals that are withdrawn when the PR changes keep stale decisions from leaking.
- **(c) Sustainable review:** labelling every PR with an estimated review time (and coloring it) lets humans pick small items into spare minutes and lets the factory size work to the review budget (I-010). Requiring extra approvals only for long-review PRs in core paths concentrates human effort where it matters.
