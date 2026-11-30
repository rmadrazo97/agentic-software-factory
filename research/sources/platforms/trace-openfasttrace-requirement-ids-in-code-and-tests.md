# OpenFastTrace (OFT): requirement tracing with Markdown spec items and coverage tags in code and tests (user guide, input formats, and the project's agent skills)

> **Source record**
> - **ID:** S-326
> - **Author / org:** itsallcode (OpenFastTrace project)
> - **Type:** platform/repository (open-source tool, docs and agent skills)
> - **Date:** repository state of 2026-11-27 (last commit in the shallow clone); latest released version 4.12.0 (4.12.1 unreleased)
> - **URL:** https://github.com/itsallcode/openfasttrace ; user guide https://openfasttrace.itsallcode.org/user_guide/user_guide.html (read from `doc/user_guide/` in the repo) ; skills in `.agents/skills/`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for: README, user guide index, "Why do I need requirement tracing", "Writing a specification", input-format reference (coverage tags), concepts (revisions), and the `openfasttrace-spec-driven-development` skill. Not read: HTML report and build-integration pages in detail.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only; the project is GPL-3.0 (copyleft), short excerpts only

## Summary
OFT is a lightweight answer to spec-to-code-to-test traceability as practised in regulated and safety-critical software, but built on plain files: requirements are Markdown items with IDs like `req~login~1`, each declares which artifact types must cover it (`Needs: dsn, impl, utest`), and code, tests and docs cover them with comment tags like `// [impl->dsn~validate-authentication-request~1]`. The trace run reports uncovered requirements and orphaned code, and bumping a requirement's revision number invalidates old coverage so it must be rechecked. The project ships agent skills, including a spec-driven-development workflow that turns a GitHub issue or Jira ticket into a per-issue changeset plan, then traced requirement and design updates, then code and tests.

## Detailed notes

### Why (user guide)
- Requirement tracing protects against forgetting planned parts, finds orphaned code/docs, tracks progress, and helps prove due diligence in audits and customer reviews.
- Workflow: write requirements/specs in Markdown with OFT items; put tags in source code that mark coverage; run OFT to trace from requirement to implementation.

### Specification items (Markdown)
- Minimal item: an ID line `` `req~this-is-the-id~1` `` (type ~ name ~ revision) followed by a description. Optional title, `Status:` (draft/proposed/approved/rejected), `Rationale:`, `Comment:`, `Needs:` (artifact types that must cover it, e.g. `dsn, uman`), `Covers:` (items it covers). Artifact types are user-defined; the project's own hierarchy is `feat` → `req` → `scn` → `dsn` → `impl` → `utest`/`itest`.
- **Revisions:** incrementing the revision "voids" all existing links to the item, forcing covering items to be reviewed when a requirement changes meaning.

### Coverage tags in code, tests and docs
- Source comments: `[impl->dsn~validate-authentication-request~1]`, optionally naming the covering item and revision (`[impl~validate-password~2->dsn~...~1]`) or adding needed coverage (`>>`).
- Markdown/RST docs: a standalone HTML comment `<!-- [doc->req~user-guide~1] -->`.
- Gherkin: scenarios can carry ID, `Covers` and `Needs` comments; full tags in Gherkin comments are also supported.
- Runs from the command line or Maven/Gradle builds; HTML/console/XML reports; the project traces itself.

### Agent skills (`.agents/skills/`)
- `openfasttrace`: syntax, coverage markers, trace validation.
- `openfasttrace-reverse-specs`: reverse-engineer missing requirements and arc42 design from docs, tests and code.
- `oft-spec-driven-development`: project contract with `doc/system_requirements.md`, `doc/design.md`, and **per-issue plans in `doc/changesets/<issue-number>-<short-title>.md`** (title with tracker reference, Goal, Scope in/out, Design References, Task List). Given an issue link, the agent reads the issue, requirements, design and quality requirements before code; decides whether the issue changes user-visible behaviour, traced requirements, design or verification; surfaces conflicts with the spec; orders spec/design tasks before code; and requires a clean trace as a verification gate.

## Key quotes
- User guide: "OFT is a requirement tracing tool. It helps you make sure that all defined requirements are covered in your code."
- Skill: "Do not jump straight to code."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q1/SDD sources (e.g. S-166 to S-189 range on intake and spec-driven tools): specs drive agent work | OFT adds machine-checked links from spec items to code and tests, plus a skill that starts from a tracker issue | ✅ complements |

## Relevance to our framework
- **(a) Signals entering as requests:** the skill's entry point is a tracker issue, recorded as `doc/changesets/<issue-number>-...md`: a file-level request → plan link that lives in the repo.
- **(b) Dedupe and evidence:** not covered.
- **(c) Trace and close the loop:** the lightest proven pattern for the **spec → code → test** hop that trackers and trailers don't cover: give each spec requirement an ID, tag code and tests with it, and fail CI on uncovered requirements or orphaned tags. For most factory clients this is optional (regulated clients only); the cheap subset is "spec item IDs + test names/tags that cite them". Revision bumps are a neat way to force re-verification when a customer-driven requirement changes.
