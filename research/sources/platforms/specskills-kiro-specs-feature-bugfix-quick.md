# Kiro Specs: Feature Specs (EARS requirements), Bugfix Specs, Quick Spec and Analyze Requirements

> **Source record**
> - **ID:** S-176
> - **Author / org:** Kiro (AWS)
> - **Type:** platform/repository (official product documentation; folder: `platforms/`)
> - **Date:** living docs; Feature Specs page "updated November 15, 2026", Analyze Requirements page "updated November 17, 2026"; other pages undated
> - **URL:** https://kiro.dev/docs/specs/ (+ https://kiro.dev/docs/specs/feature-specs/, https://kiro.dev/docs/specs/bugfix-specs/, https://kiro.dev/docs/specs/quick-spec/, https://kiro.dev/docs/specs/analyze-requirements/, https://kiro.dev/docs/specs/best-practices/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: text of the six pages read; workflow diagrams did not load ("Loading diagram..."); the Requirements-First, Design-First, Plan mode and Correctness subpages were not read. Kiro's own prompts are closed source, so only the documented behaviour is recorded.
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Kiro builds the spec process into its IDE/CLI/web agent. A spec is a folder under `.kiro/specs/` with three files: `requirements.md` (user stories and acceptance criteria in **EARS** notation, `WHEN … THE SYSTEM SHALL …`), `design.md` and `tasks.md`. The user picks the **spec type** up front: Feature (Requirements-First or Design-First), Bugfix (with "current / expected / unchanged" behaviour) or **Quick Spec**, which asks its clarifying questions up front and then generates all three files with **no approval gates**. An optional **Analyze Requirements** pass reasons across all requirements and streams clarifying questions with selectable fixes. The docs explicitly map request types to depth: chat for one-line fixes, Bugfix Spec for critical or regression-prone bugs, Quick Spec for well-understood features, standard Feature Spec for unfamiliar, iterative or compliance-sensitive work. S-152 already covers Kiro's property-based testing ("Correctness"); this record covers the spec workflow.

## Detailed notes

**Spec types and when to use them**
- Getting started: Kiro asks whether you are building a feature or fixing a bug; for features you choose Requirements-First or Design-First (a default can be set to skip the question). Workflows can't be switched after a spec starts.
- **Feature Spec** "best for": complex features needing structured planning, many implementation tasks, team documentation, requirements or design needing iteration. "Not ideal for": bug fixes, exploratory coding without clear goals.
- **Requirements-First** (requirements → design → tasks): you know the behaviour, architecture is flexible, product-led work. **Design-First** (design → requirements → tasks): an architecture already exists, strict non-functional requirements (latency, throughput, compliance), porting design docs, exploring feasibility.
- **Quick Spec:** "a session mode that auto-generates requirements, design, and tasks in a single pass". Kiro asks clarifying questions up front (scope, constraints, edge cases), then writes all three files "with no approval gates between phases". For well-understood features where you trust the output and rapid prototyping; standard specs when exploring unfamiliar territory, iterating requirements, or "when the review gates genuinely add value". Best-practices adds: use Quick Spec if you have "been defaulting to Vibe mode because the standard Spec flow felt too heavy".
- **Vibe mode:** conversational, saves no spec artifacts; "Generate spec" turns a vibe conversation into a spec session.
- **Bugfix Spec vs. quick fix:** use a Bugfix Spec when the bug is on a critical path, earlier fixes caused regressions, the root cause isn't obvious, or documentation is needed for compliance; a quick fix in chat is fine for typos, simple logic errors, one-line changes.

**Artifact formats**
- `requirements.md`: user stories plus acceptance criteria in EARS ("Easy Approach to Requirements Syntax"): `WHEN [condition/event] THE SYSTEM SHALL [expected behavior]`, e.g. a form with invalid data → display validation errors next to the fields. Claimed benefits: clarity, testability ("can be directly translated into test cases"), traceability, completeness.
- `bugfix.md` (replaces requirements for bugfix specs): **Current Behavior** `WHEN [condition] THEN the system [incorrect behavior]`; **Expected Behavior** `WHEN [condition] THEN the system SHALL [correct behavior]`; **Unchanged Behavior** `WHEN [condition] THEN the system SHALL CONTINUE TO [existing behavior]`. Design then records root cause, fix and properties to test; tasks include property-based tests that the bug reproduces, is fixed, and nothing regressed. A good bug prompt gives reproduction steps, current and expected behaviour and constraints (what must not change).
- `design.md`: architecture, sequence diagrams, components and interactions, data flow, error handling, testing strategy.
- `tasks.md`: discrete trackable tasks; "Run all Tasks" builds a dependency graph and runs independent tasks in concurrent waves (only incomplete required tasks).

**Clarifying questions**
- Quick Spec front-loads them before generation; standard specs rely on reviewing each artifact.
- **Analyze Requirements** (after requirements, before design; feature specs only): finds logical inconsistencies (individually fine, jointly impossible), ambiguities ("large files", "fast response times"), conflicting functional vs. non-functional constraints, unstated assumptions, and missing edge cases (failure modes, boundaries, concurrency). Findings arrive as chat questions naming the requirements involved, explaining the issue and offering **suggested fixes to select**; the user can also type an answer or dismiss a question "if the ambiguity is intentional". `requirements.md` updates as questions are resolved. It takes minutes; recommended for complex, domain-sensitive (finance, health, compliance) or Quick-Spec-generated requirements; skippable for small, well-understood specs.

**Human approval**
- Standard specs move phase by phase; a floating **Review** button opens Markdown Review, where the user comments on passages and sends the comments to Kiro together. The docs contrast this with Quick Spec's lack of "approval gates between phases"; the click-by-click approval UI is not described in the pages read.

**Keeping specs in sync**
- Requirements-First: edit `requirements.md` (or ask Kiro), ask Kiro to update `design.md`, then "Sync Files" in `tasks.md` to create tasks for new requirements. Design-First: edit design, ask Kiro to validate and regenerate requirements, then sync tasks.
- Already-implemented tasks: "Sync Files" or asking Kiro checks which tasks are complete.
- One spec per feature, many per repo; specs live in version control beside the code; cross-team sharing via a central specs repo linked by submodules, packages or symlinks. Existing PRDs are imported through MCP (Jira, Confluence) or by referencing a file (`#foo-prfaq.md Generate a spec from it`).

**Framework vs. content**
- The process is product code: spec types, phase gates, Analyze Requirements and task waves are IDE/agent features. The artifacts are plain Markdown in the repo.

## Key quotes
- "WHEN [condition/event] THE SYSTEM SHALL [expected behavior]" (Feature Specs, EARS pattern)
- "WHEN [condition] THEN the system SHALL CONTINUE TO [existing behavior]" (Bugfix Specs, unchanged behaviour)
- "Rapid prototyping where speed matters more than review" (Quick Spec, when to use)
- "You can also type a custom answer or dismiss a question if the ambiguity is intentional." (Analyze Requirements)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-152 / F-007: Kiro links requirements to properties and generated tests | Bugfix design lists properties to test; tasks include property-based tests for reproduce / fixed / no regression | ✅ consistent |
| Depth should depend on the request class (Q1 brief) | Docs map chat fix / Bugfix Spec / Quick Spec / Feature Spec to request types, but the user chooses; no automatic classifier | ✅ confirmed as guidance, ⚠️ not automated |

## Relevance to our framework
- **(a) Classifying requests:** Kiro's decision table is a ready classifier rubric: trivial fix (typo, one-liner) → no spec; bug on a critical path, with regressions or unclear root cause → bugfix spec; well-understood feature → quick spec; unfamiliar, iterative or compliance-sensitive feature → full spec with gates. Our factory can apply it automatically on arrival instead of asking the user to pick.
- **(b) How much to ask:** two modes worth copying: **front-loaded questions then no gates** (Quick Spec) for medium requests, and **analysis-driven questions** (cross-requirement inconsistencies, vague adjectives, missing edge cases, each with selectable fixes and a "dismiss, it's intentional" option) for large ones.
- **(c) Spec format and approval:** EARS for feature acceptance criteria and the three-part **current / expected / unchanged** template for bugs (the "unchanged" list is a cheap regression contract). Gates between phases are optional per class, which matches risk-tiered approvals (F-003).
- **(d) Packaging:** Kiro shows the target behaviour but implements it in product code; to stay thin (ADR-0003) we would need to express the type choice, EARS rules and analysis checklist as skills and templates.
