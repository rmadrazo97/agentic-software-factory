# Agent OS v3 (Builder Methods): `/shape-spec`, `/plan-product` and standards injection; spec writing handed back to Plan Mode

> **Source record**
> - **ID:** S-178
> - **Author / org:** Brian Casel / Builder Methods (open-source project `buildermethods/agent-os`)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** v3.0 released 2026-01-20 (CHANGELOG); default-branch commit `e892e61d322759165e7d9173e92c1010406c9f4d` of 2026-10-07
> - **URL:** https://github.com/buildermethods/agent-os (files read: `README.md`, `CHANGELOG.md` (v3.0 and v2.1.x entries), `commands/agent-os/shape-spec.md`, section headings of `plan-product.md`, `discover-standards.md` and `inject-standards.md`, `config.yml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for `shape-spec.md`, README and the v3 changelog entry; other commands read at heading level only. The docs site (buildermethods.com/agent-os) was not read.
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short quotes only (the repository is MIT-licensed)

## Summary
Agent OS began in 2025 as a full spec-driven framework (spec writing, task lists, implementation orchestration). Its v3 release (January 2026) **retired most of that** and kept only two jobs: managing coding **standards** (discover, index, inject) and **shaping** a spec before Plan Mode takes over. The changelog's reason is that Claude Code's plan mode, todo lists and frontier models now handle spec writing, task breakdown and orchestration. `/shape-spec` must run inside plan mode, asks a short fixed sequence of questions with the AskUserQuestion tool (scope, visuals, reference code, product alignment, applicable standards), and makes "Save spec documentation" the plan's Task 1, so approving the plan also persists the spec folder. It is the clearest evidence in this batch that **spec frameworks are thinning toward "questions + templates on top of the agent's own plan mode"**.

## Detailed notes

**Why v3 shrank (CHANGELOG, v3.0, 2026-01-20)**
- Spec writing "now best handled using Plan mode"; task breakdown handled by tools' own todo lists; implementation orchestration retired because frontier models delegate on their own.
- What remains: `/discover-standards` (extract conventions from the codebase into standards files), `/inject-standards` (inject relevant standards into a conversation, a plan or a Claude Skill, using `standards/index.yml` to match), `/index-standards`, a sync script back to base profiles, `/plan-product`, and `/shape-spec`.
- Existing standards, specs and product docs keep their format; only commands changed.
- An earlier entry (v2.1.1) tightened the spec.md template to be "shorter, easier to scan, and covering only the essentials".

**`/shape-spec` (for "significant work", run in plan mode)**
- Guidelines: always use AskUserQuestion; offer suggestions the user can confirm or correct; keep it lightweight ("shaping, not exhaustive documentation"). If not in plan mode, stop and tell the user to enter it.
- Step 1, scope: "What are we building?", then 1–2 clarifying questions only if scope is unclear (new vs. change, expected outcome, constraints).
- Step 2, visuals (mockups, screenshots, examples, or "none").
- Step 3, reference implementations in the codebase to study.
- Step 4, product context: if `agent-os/product/` has mission, roadmap or tech-stack files, summarise and ask whether the feature should align with them.
- Step 5, standards: read `standards/index.yml`, propose the applicable standards as a numbered list, user confirms or adjusts.
- Step 6–9: folder `agent-os/specs/YYYY-MM-DD-HHMM-<slug>/`; present the plan with **Task 1 = save spec documentation** (`plan.md`, `shape.md` with Scope / Decisions / Context / Standards Applied, `standards.md` with the full text of each applied standard, `references.md`, `visuals/`); confirm the structure; fill implementation tasks; final "approve / adjust".
- There is no acceptance-criteria section in the shaping templates; done-ness lives in the plan the agent's plan mode writes.

**`/plan-product`**
- Uses AskUserQuestion to gather the product vision (→ `mission.md`: Problem, Target Users, Solution), a phased roadmap (→ `roadmap.md`: Phase 1 MVP, Phase 2 Post-Launch) and the tech stack (→ `tech-stack.md`), checking for existing files first.

**Human approval and sync**
- Approval is the host tool's plan-mode approval; the spec folder is written as the first task of the approved plan.
- No mechanism for keeping specs in sync with code; the tips say specs stay discoverable so someone can later "understand what was built and why". Standards (not specs) are the living artefact, synced back to profiles.

**Framework vs. content**
- Almost all content: six Markdown commands and an installer (`project-install.sh`, `sync-to-profile.sh`, ≈1,200 lines of shell) that copies profiles and commands into a project.

## Key quotes
- "Spec creation now defers to **Plan Mode** (Claude Code, Cursor, or any agent with plan mode)" (CHANGELOG v3.0)
- "Implementation/orchestration phases retired—frontier models handle this well on their own now" (CHANGELOG v3.0)
- "Keep it lightweight — This is shaping, not exhaustive documentation" (`shape-spec.md`)
- "Task 1 always being \"Save spec documentation\"" (`shape-spec.md`, Step 7)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: don't build a harness; configure the tools people already use | Agent OS removed its own orchestration and spec phases in favour of the host agent's plan mode | ✅ consistent (independent move in the same direction) |
| Q1: the factory should produce a formal spec with acceptance criteria | `/shape-spec` produces shaping notes and a plan, not acceptance criteria | ⚠️ differs: lighter than a validation contract |

## Relevance to our framework
- **(a) Classifying requests:** only "significant work" is shaped; anything else goes straight to the agent. No explicit classifier.
- **(b) How much to ask:** a fixed, short question set (scope, visuals, reference code, product fit, standards) where most questions are confirmations of the agent's suggestions. Good as the "medium" class: 3–5 confirm-or-correct questions.
- **(c) Spec format and approval:** the "Task 1 saves the spec" trick ties spec persistence to plan approval with zero framework code. The `standards.md` copy of applicable rules is a useful idea: the spec carries the exact standards it was approved under.
- **(d) Packaging:** strong evidence that spec scaffolding is being absorbed by host agents (plan mode, todo lists, AskUserQuestion). Our layer should add only what host tools lack: classification, client standards and context, approval gates and the validation contract.
