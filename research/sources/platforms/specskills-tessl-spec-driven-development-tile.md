# Tessl `tessl-labs/spec-driven-development` tile: requirement-gathering, spec-writer, spec-verification and work-review skills

> **Source record**
> - **ID:** S-177
> - **Author / org:** Tessl (tile published by `tessl-labs` in the Tessl Registry)
> - **Type:** platform/repository (skill package in a public registry; folder: `platforms/`)
> - **Date:** tile version 2.0.1 (latest at retrieval); publication date not shown
> - **URL:** https://tessl.io/registry/tessl-labs/spec-driven-development (+ file pages under https://tessl.io/registry/tessl-labs/spec-driven-development/2.0.1/files/…: `skills/requirement-gathering/SKILL.md`, `skills/spec-verification/SKILL.md`, `skills/work-review/SKILL.md`, `rules/one-question-at-a-time.md`, `rules/spec-before-code.md`, `docs/spec-format.md`; file listing and README via https://tessl.io/registry/tessl-labs/spec-driven-development/files)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the six files named above were read in full (rendered registry pages); `skills/spec-writer/SKILL.md`, `rules/spec-format-compliance.md`, `docs/spec-styleguide.md`, `docs/index.md` and the two validation scripts were not read. The README was read only through a summarising fetch tool.
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short quotes only (the tile README states an MIT license; the LICENSE file itself was not opened)

## Summary
Tessl packages spec-driven development as a "tile": four skills, three always-on rules, docs and validation scripts, installed into an agent with the Tessl CLI. The flow is **requirement gathering → stakeholder approval → implementation → review**. Requirement gathering is an interview that asks **one question per message**, prioritised by impact, and ends only when the stakeholder explicitly confirms a summary. The spec format (`*.spec.md`) is the most code-anchored of the frameworks surveyed: YAML frontmatter with **`targets`** (the source files or globs the spec describes) and inline **`[@test]` links** from each requirement to the test file that proves it. Two skills then keep spec and code in sync: `spec-verification` checks links, runs the linked tests and hunts drift; `work-review` checks every requirement against the code with file:line evidence and adds "discovered requirements" back into the spec. The registry page reports an eval score of 1.19× across 9 eval scenarios (Tessl's own metric; method not read).

## Detailed notes

**Rules (always applied)**
- `spec-before-code`: never implement without an approved spec. If relevant specs exist, verify they're still accurate; if none, gather requirements and write one first. Counts as approval: the stakeholder says it's accurate, or corrects and then confirms. Does **not** count: silence, "just do it" without reviewing, or the agent's own judgement. Exceptions: trivial changes that don't alter behaviour (typos, formatting) and emergency hotfixes, for which a spec must be written retroactively.
- `one-question-at-a-time`: in live conversation ask exactly one question per message and wait. Numbered lists of questions and "A few quick questions:" count as bundling. Does not apply to written documents that list questions for someone else (there, completeness matters more).
- `spec-format-compliance`: not read.

**`requirement-gathering` skill**
- Triggers: a new feature, bug or refactor request without clear acceptance criteria, or one existing specs don't cover.
- Steps: review existing specs in `specs/`; list gaps (scope boundaries, edge cases and error handling, boundary conditions, integration points, non-functional needs); interview one question at a time, scope and core behaviour first, edge cases second; summarise; get explicit approval (re-confirm after corrections).
- Good questions are "specific and bounded" (e.g. 404 vs. empty list when nothing matches); bad ones are open-ended ("What should the API do?") or bundled.
- Output: a confirmed summary with Scope (in/out), Core behaviour, Edge cases, Constraints. Success: zero ambiguous requirements left, explicit confirmation, no implementation started.

**Spec format (`docs/spec-format.md`)**
- Files end in `.spec.md`; often start with a code block of the public API (signatures).
- Frontmatter: `name`, `description`, `targets` (relative paths or globs; at least one required).
- Requirements are prose bullets grouped under headings (e.g. "Error handling"), each followed by `[@test] ../tests/...` pointing to the test that verifies it.

**`spec-verification` skill (sync with code)**
- Find all `*.spec.md`; validate structure with `validate-specs.sh` and `check-spec-links.sh` (targets exist, globs match, `[@test]` files exist, frontmatter complete).
- Run every linked test; if one fails, decide whether the test, the code or the spec is wrong.
- Read target files and look for drift: behaviour not in the spec, tests without requirements and vice versa, renamed files still referenced, new code paths no requirement covers.
- Fix: if code changed behaviour, update the spec first and re-verify; if the spec is stale, update it; fix broken links. Output a dated report (specs checked, broken links, drift, actions).

**`work-review` skill**
- Find specs whose `targets` match the changed files; for every requirement record where it is implemented (file and line) and confirm edge cases and linked tests.
- Any failing linked test fails the review.
- "Capture ALL discovered requirements": functions, behaviours, error paths, defaults or config in the code that the spec doesn't mention get added to the spec with their tests.
- Passes when all requirements are checked, all linked tests pass and no discovered requirement is left undocumented.

**Framework vs. content**
- Entirely content: Markdown skills and rules plus two shell scripts. The Tessl CLI and registry only install, version and score the tile.

## Key quotes
- "Never begin implementation without an approved spec." (`rules/spec-before-code.md`)
- "Silence or no response" and "Your own judgment that the spec is probably fine" are listed under "What does NOT count as approval" (`rules/spec-before-code.md`)
- "Numbered lists of questions in a single message — still bundled" (`rules/one-question-at-a-time.md`)
- "If code changed behavior: update the spec first, then re-verify" (`skills/spec-verification/SKILL.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-007: each check in the validation contract names its evidence | Each requirement links to a concrete test file via `[@test]`; review records file:line evidence per requirement | ✅ consistent (tests only; no browser/device evidence) |
| Trivial changes need no spec (Q1 brief) | Explicit exception for typo/formatting changes that don't alter behaviour; hotfixes get a retroactive spec | ✅ confirmed |

## Relevance to our framework
- **(a) Classifying requests:** the rule's exceptions give a minimal classifier: behaviour-preserving trivial change → no spec; emergency hotfix → build now, spec retroactively; everything else → spec first.
- **(b) How much to ask:** gap list first (from existing specs), then one bounded question at a time, scope before edge cases, ending in a summary the stakeholder must confirm. Its explicit list of what is *not* approval (silence, "just do it", the agent's own judgement) is worth copying verbatim into our approval skill.
- **(c) Spec format and approval:** `targets` + `[@test]` links make the spec machine-checkable against the repo: a script can prove every requirement has a test that exists and passes. This is a cheap way to make our validation contract (F-007) traceable per requirement.
- **(d) Packaging:** the clearest example of the whole process as a distributable skill pack (skills + always-on rules + docs + scripts) with versioning and evals; matches ADR-0003's "skill packs for the major tools". The post-merge "discovered requirements" step is the missing piece in Spec Kit and Kiro for keeping specs true to code.
