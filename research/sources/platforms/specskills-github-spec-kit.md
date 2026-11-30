# GitHub Spec Kit: constitution, specify, clarify, plan, tasks, analyze, plus the `assess` and `bug` tracks

> **Source record**
> - **ID:** S-174
> - **Author / org:** GitHub (open-source project `github/spec-kit`)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** CLI `1.4.6.dev0` (pyproject); CHANGELOG top entry 1.4.5, 2026-11-25; default-branch commit `f2010547121b3351e4923fe467205079e4593a32` of 2026-11-25
> - **URL:** https://github.com/github/spec-kit (files read: `templates/spec-template.md`, `templates/plan-template.md`, `templates/tasks-template.md`, `templates/constitution-template.md`, `templates/commands/{specify,clarify,analyze,converge}.md` and the descriptions of all nine core commands, `extensions/assess/README.md`, `extensions/bug/README.md`, `bundles/assess/README.md`, `workflows/README.md`, `workflows/speckit/workflow.yml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed (shallow clone). Not read: the Python CLI internals (`src/specify_cli`), the community catalogs, and the published docs site.
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short quotes only (the repository is MIT-licensed, so fuller excerpts would be allowed)

## Summary
Spec Kit is the most widely copied "spec process as slash commands" toolkit. The process lives almost entirely in Markdown: nine core command prompts (`constitution`, `specify`, `clarify`, `checklist`, `plan`, `tasks`, `analyze`, `converge`, `implement`) and five templates. The Python CLI only installs those prompts for the user's agent, resolves layered templates and runs optional YAML workflows. Its clarification design is the key detail for us: `specify` makes informed guesses and allows at most **3** `[NEEDS CLARIFICATION]` markers, ranked scope > security/privacy > UX > technical; `clarify` asks at most **5** questions, **one at a time**, each multiple-choice or short-answer **with a recommended option**, and writes every answer straight back into the spec. Recent releases add a **discovery track** in front of the spec (`assess`: intake → research → define → shape → decide, which ends in go / needs-clarification / kill) and a lighter **bug track** (assess → fix → test). An optional workflow file adds explicit human **approve/reject gates** after the spec and after the plan.

## Detailed notes

**Artifacts and their sections**
- `memory/constitution.md` (from `constitution-template.md`): numbered core principles (examples: library-first, CLI interface, "Test-First (NON-NEGOTIABLE)", integration testing, observability/versioning/simplicity), plus governance. The constitution acts as a gate on every later artifact.
- `specs/<NNN-short-name>/spec.md` (from `spec-template.md`): header with feature branch, date, status `Draft` and the raw user input. Mandatory sections: **User Scenarios & Testing** (user stories prioritized P1/P2/P3, each "independently testable" as a viable MVP slice, with "Why this priority", "Independent Test" and numbered **Given/When/Then acceptance scenarios**; plus Edge Cases), **Requirements** (`FR-001 … System MUST …`, unclear items written inline as `[NEEDS CLARIFICATION: …]`; Key Entities if data is involved), **Success Criteria** (`SC-001 …`, measurable and technology-agnostic), **Assumptions** (the defaults the agent chose).
- `plan.md`: technical context, a **Constitution Check** section marked as a gate that "Must pass before Phase 0 research. Re-check after Phase 1 design", project structure, and a Complexity Tracking table used only to justify constitution violations (violation / why needed / simpler alternative rejected because). Plan also produces research, data model, contracts and quickstart docs.
- `tasks.md`: format `[ID] [P?] [Story] Description`; `[P]` marks tasks that can run in parallel; tasks grouped by user story so each story can ship alone.
- `checklists/requirements.md`: a spec-quality checklist (no implementation details, no remaining clarification markers, testable requirements, measurable and technology-agnostic success criteria, bounded scope, every FR has acceptance criteria).

**`specify`: how much to ask**
- Generates a 2–4 word short name, creates the numbered feature directory, writes the resolved template, then fills it from the user's description.
- For gaps: make informed guesses from context and industry standards; only mark `[NEEDS CLARIFICATION]` when the choice significantly changes scope or UX, has several reasonable interpretations, and has no reasonable default. Hard limit of 3 markers; priority scope > security/privacy > UX > technical details.
- Lists defaults it should **not** ask about (data retention, performance targets, error handling, auth method, integration patterns).
- Self-validates against the quality checklist (up to 3 fix iterations). Remaining markers are presented together as up to 3 questions, each with context, an A/B/C/Custom table of suggested answers and their implications; the user answers in one message ("Q1: A, Q2: Custom …").
- Success criteria must be measurable, technology-agnostic, user-focused and verifiable; the template gives good and bad examples ("API response time is under 200ms" is listed as too technical).

**`clarify`: the targeted interview**
- Runs a coverage scan over a fixed taxonomy (functional scope, domain/data model, UX flow, non-functional attributes, integrations, edge cases, constraints/trade-offs, terminology, completion signals such as testable acceptance criteria, placeholders and vague adjectives), marking each Clear / Partial / Missing.
- Builds an internal queue of at most 5 questions ranked by Impact × Uncertainty; only questions whose answer changes architecture, data model, task breakdown, test design, UX, operations or compliance.
- Asks exactly one question at a time; each must be a real interrogative, followed by a one-sentence "why it matters", a **Recommended** option with reasoning, and an options table (2–5 choices or a ≤5-word short answer). The user can reply "yes" to accept the recommendation. Future questions are never revealed.
- After each answer: append `- Q: … → A: …` under `## Clarifications / ### Session YYYY-MM-DD` in the spec, then edit the affected section (requirements, data model, success criteria, edge cases) and save immediately. Contradicting older text is replaced, not duplicated.
- Skipping clarify is allowed (e.g. a spike) but the agent must warn that rework risk rises.

**Consistency and sync with code**
- `analyze`: read-only cross-artifact check of spec, plan and tasks (duplicates, ambiguity, under-specification, coverage gaps, inconsistencies), severity CRITICAL/HIGH/MEDIUM/LOW. Constitution conflicts are always CRITICAL. It offers a remediation plan but edits nothing without explicit approval.
- `converge`: compares the current codebase with spec, plan and tasks and appends any unbuilt work as new tasks so `implement` can finish it. This is the only built-in "spec vs. code" reconciliation; there is no reverse step that updates the spec from code.

**Human approval**
- Interactive use: the human runs each command in turn and reviews the files; commands end with a "readiness for next phase" report and handoff buttons (e.g. "Build Technical Plan", "Clarify Spec Requirements").
- `workflows/speckit/workflow.yml` ("Full SDD Cycle"): specify → **gate** "Review the generated spec before planning" (approve/reject, reject aborts) → plan → **gate** "Review the plan before generating tasks" → tasks → implement. Gate verdicts can be passed as inputs, so the same workflow runs unattended with pre-supplied verdicts.

**Tracks in front of and beside the spec**
- `assess` extension (discovery): five commands write `intake.md`, `research.md` (must include an "Evidence Against the Idea" section; unsourced claims tagged `ASSUMPTION`), `problem.md`, `concept.md` (2–3 options with "appetite") and `decision.md` (go / needs-clarification / kill). A `go` requires a valid problem, adequate evidence and a shaped concept; otherwise the verdict is downgraded to needs-clarification. `define` is the minimum viable stage and can run directly on user input. Clarifications are resolved by editing the artifact in place, not by re-running the stage. A bundled workflow adds a final `review-verdict` human gate. Handoff to `specify` is manual.
- `bug` extension: `assessment.md` (is it a real bug, suspected code paths, proposed fix) → `fix.md` → `test.md` (re-run the reproduction and record the result), all under `.specify/bugs/<slug>/`. There is no spec for bugs.
- Automated mode is anticipated in both: when no human can answer, the agent generates the slug itself and never overwrites existing artifacts.

**Framework vs. content**
- The process is Markdown prompts and templates; the CLI (≈85k lines of Python in `src/`) handles installation for many agents, template layering (presets and extensions can `append`, `prepend` or `wrap` a template), extension hooks (`before_specify`, `after_specify` etc. declared in `.specify/extensions.yml`) and the workflow engine. Hooks are executed by the agent reading the YAML, as instructed in each command prompt.

## Key quotes
- "LIMIT: Maximum 3 [NEEDS CLARIFICATION] markers total" (`templates/commands/specify.md`)
- "Prioritize clarifications by impact: scope > security/privacy > user experience > technical details" (`specify.md`)
- "Present EXACTLY ONE question at a time." (`templates/commands/clarify.md`)
- "The pipeline is a funnel: most ideas should be killed or parked before `shape`." (`extensions/assess/README.md`)
- "Constitution conflicts are automatically CRITICAL" (`templates/commands/analyze.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| The factory should ask "nothing for trivial changes, a few targeted questions for medium ones, a formal spec for large ones" (Q1 brief) | Spec Kit has no size classifier. It caps questions (3 in `specify`, 5 in `clarify`) and offers separate tracks (assess for ideas, bug for defects, full SDD for features), chosen by the human | ⚠️ differs: depth is capped per command, not chosen by class |
| F-007: a validation contract is written before code and approved with the plan | Acceptance lives in the spec as Given/When/Then scenarios and measurable SC-xxx criteria; the optional workflow puts a human gate after spec and after plan | ✅ consistent (no per-check tool/evidence field) |
| ADR-0003: keep our layer thin; the process is content | The process is Markdown; the CLI mostly installs and layers prompts | ✅ confirmed |

## Relevance to our framework
- **(a) Classifying requests:** Spec Kit classifies by *which command the human starts* (assess / bug / specify), not automatically. The `assess` funnel's go / needs-clarification / kill verdict is a ready-made outcome set for large or doubtful requests; the bug track is a model for a spec-less lane.
- **(b) How much to ask:** adopt the hard caps and the ranking: guess with documented assumptions first, at most 3 open questions in the first draft and at most 5 in a clarify pass, ranked scope > security > UX > technical and by Impact × Uncertainty, with a "don't ask about these defaults" list. Every question carries a recommended answer so "yes" is enough.
- **(c) Spec format and approval:** user stories with independent tests and Given/When/Then, `FR-xxx` and measurable `SC-xxx` IDs, an Assumptions section, an in-spec `## Clarifications` log, and a quality checklist the agent runs on its own draft. Approval as a workflow `gate` step whose verdict can come from a person or from a pre-set input fits our risk-tiered approvals (F-003).
- **(d) Packaging:** a clear example of "process as Markdown commands + templates", with hooks and template layering for per-client overrides. The cost is heavy prompts (`specify.md` is long, largely hook boilerplate); our skills should keep hook logic in the service, not repeated in every prompt.
