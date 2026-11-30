# OpenSpec: change proposals, delta specs, "lite vs. full" rigor and archive-to-source-of-truth

> **Source record**
> - **ID:** S-175
> - **Author / org:** Fission AI (open-source project `Fission-AI/OpenSpec`)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** package version 2.2.0; default-branch commit `bf31e0b5d18a225809daff8c65d2f081d5178c97` of 2026-11-29
> - **URL:** https://github.com/Fission-AI/OpenSpec (files read: `README.md`, `docs/concepts.md`, `docs/reviewing-changes.md`, the `/opsx:sync` part of `docs/commands.md`, `schemas/spec-driven/schema.yaml` (proposal and specs artifact instructions), `skills/openspec-explore/SKILL.md` (stance and planning sections), the opening of `skills/openspec-ff-change/SKILL.md`, the "Completeness / Correctness / Coherence" outline of `skills/openspec-verify-change/SKILL.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the files above were read; the remaining 10 skills, the design/tasks parts of the schema and the TypeScript CLI were only listed, not read
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short quotes only (the repository is MIT-licensed, so fuller excerpts would be allowed)

## Summary
OpenSpec splits a repo's `openspec/` folder into **`specs/`** (the source of truth: how the system behaves today, organised by capability) and **`changes/`** (one folder per proposed change with `proposal.md`, delta specs, `design.md`, `tasks.md`). A change's specs are **deltas** (`## ADDED / MODIFIED / REMOVED / RENAMED Requirements`) that merge into the main specs when the change is archived, which is how specs stay in sync with shipped code. Requirements use SHALL/MUST and every requirement needs at least one `#### Scenario:` with WHEN/THEN. It argues for **progressive rigor**: a "lite" spec by default and a "full" spec only for cross-team, contract, migration, security or rework-prone changes. The human review happens at exactly two moments: the plan (before any code) and the code (with `verify`). The whole process ships as Agent Skills plus a schema YAML whose per-artifact `instruction` fields are the prompts; the CLI validates structure and merges deltas.

## Detailed notes

**Philosophy and rigor levels**
- Stated principles: fluid not rigid (no phase gates), iterative not waterfall, easy not complex, brownfield-first.
- "Keep It Lightweight: Progressive Rigor": **lite spec (default)** = short behaviour-first requirements, clear scope and non-goals, a few concrete acceptance checks. **Full spec (for higher risk)** = cross-team or cross-repo changes, API/contract changes, migrations, security/privacy concerns, or changes where ambiguity would cause expensive rework.
- A change with no behaviour change (pure refactor, tooling, docs) sets `skip_specs: true` in `.openspec.yaml`; `openspec validate` otherwise rejects a change with zero deltas. The schema says not to invent a requirement just to pass validation.

**Artifacts (default `spec-driven` schema: proposal → specs → design → tasks)**
- `proposal.md`: **Why** (1–2 sentences, why now), **What Changes** (bullets, `BREAKING` marked), **Capabilities** (new capabilities, each becoming `specs/<capability>/spec.md`, named for durable behaviour like `user-auth` rather than the work item; modified capabilities using the exact existing path), **Impact** (code, APIs, dependencies). The agent must research the existing capability inventory with `openspec list --specs` / `openspec show` before filling Capabilities. Kept to 1–2 pages.
- Delta `specs/**/spec.md`: one file per capability; `### Requirement: <name>` with SHALL/MUST text (≤500 characters, one behaviour per requirement), each with `#### Scenario:` blocks containing a WHEN/GIVEN trigger and a THEN outcome. MODIFIED must restate the full updated requirement; REMOVED must give Reason and Migration; new capabilities open with `## Purpose`. `openspec validate --strict` turns style warnings into failures.
- `design.md`: technical approach, architecture decisions with reasons, data flow, file changes ("only for bigger changes" per the review guide).
- `tasks.md`: numbered checklist grouped by heading; each task small enough for one session, states how it is verified, and tests/docs land inside the group that needs them.
- "A spec is a behavior contract": put observable behaviour, inputs/outputs/errors, external constraints and testable scenarios in specs; keep class names, library choices and step-by-step plans in design/tasks. Test: if the implementation can change without changing externally visible behaviour, it doesn't belong in the spec.

**Asking questions (explore skill)**
- `openspec-explore` is "a stance, not a workflow": a read-only thinking partner that may not write code. Before asking a factual question it must inspect specs, code, tests and config; never ask the user to repeat facts it can verify.
- Ask one focused question at a time, say why it matters and which decision it unlocks, resolve blocking decisions before dependent details, offer a grounded recommendation with alternatives, and keep a record separating confirmed decisions, proposed defaults and open questions. "Silence is not acceptance"; accepting an answer is not permission to write files, which needs a separate yes/no.
- `/opsx:ff` (fast-forward) generates all artifacts in one go when the user already knows what they want; `/opsx:propose` does the same from a description.

**Human approval and review (`docs/reviewing-changes.md`)**
- Two review moments: after propose (before apply) and after build (with `/opsx:verify`).
- Read in the order that lets you stop earliest: proposal (right problem? scope creep?) → spec deltas (is "done" defined correctly? the most valuable catch is what's missing) → tasks (each traceable to a requirement, nothing outside approved scope).
- Pushing back is cheap: edit the Markdown or tell the AI; nothing is locked. There is no formal approval state.
- `verify` reports three dimensions: Completeness (tasks and spec coverage), Correctness (requirements and scenario coverage in code), Coherence (design adherence).

**Keeping specs in sync**
- `/opsx:archive` moves the change to `changes/archive/YYYY-MM-DD-<name>/` and merges deltas into `openspec/specs/` (ADDED appended, MODIFIED replaced, REMOVED deleted). `/opsx:sync` merges without archiving. Parallel changes touching the same spec don't conflict unless they modify the same requirement.
- "Stores" (beta) put `openspec/` in its own repo so several code repos and teams share one set of specs and changes.

**Framework vs. content**
- The process lives in 13 skills (≈3,000 lines of SKILL.md) and the schema's `instruction` text, which projects can replace with custom schemas. The TypeScript CLI (≈59k lines) handles init for many tools, status, instructions, validation, delta parsing and merging, stores and a dashboard.

## Key quotes
- "A spec is a behavior contract, not an implementation plan." (`docs/concepts.md`)
- "Most changes should stay in Lite mode." (`docs/concepts.md`)
- "catching a wrong turn in a one-paragraph plan is nearly free. Catching the same wrong turn in 300 lines of code is not." (`docs/reviewing-changes.md`)
- "The AI faithfully writes down what you *said*. Your job is to notice what you *forgot* to say." (`docs/reviewing-changes.md`)
- "Silence is not acceptance." (`skills/openspec-explore/SKILL.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Specs must stay in sync with code over time (Q1) | Deltas merge into a living `specs/` folder on archive; specs describe current behaviour | ✅ confirmed as a mechanism |
| Large requests need a formal spec, small ones less (Q1 brief) | Lite by default, full spec for higher-risk change types; `skip_specs` for no-behaviour changes | ✅ consistent (judged by risk type, not size) |
| A human approves the spec (F-003, F-007) | Review is advised at plan and code time, but there is no approval state; nothing is locked | ⚠️ differs: approval is a convention, not a gate |

## Relevance to our framework
- **(a) Classifying requests:** use OpenSpec's risk triggers as classifier rules for "needs a full spec": cross-team/cross-repo, API or contract change, migration, security/privacy, or high rework cost from ambiguity. Add `skip_specs` as the class for refactors, tooling and docs (no behaviour change, no spec).
- **(b) How much to ask:** the explore stance (look before asking, one question with its reason and a recommendation, dependencies first, silence is not consent) is a good default for medium requests.
- **(c) Spec format and approval:** adopt **delta specs against a living capability spec** for brownfield client repos: ADDED/MODIFIED/REMOVED requirements with WHEN/THEN scenarios, merged into the source of truth when the PR merges. The review guide's order (proposal → deltas → tasks, stop at first wrong file) is a good reviewer brief. Approval must be added by us as a work-item gate, because OpenSpec deliberately has none.
- **(d) Packaging:** the "schema YAML with an `instruction` per artifact" pattern lets a client swap artifact sets without code; the CLI's validator is the one piece of code worth having (structure checks the agent can run).
