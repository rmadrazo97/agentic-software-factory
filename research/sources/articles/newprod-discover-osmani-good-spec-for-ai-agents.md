# How to write a good spec for AI agents (Addy Osmani)

> **Source record**
> - **ID:** S-373
> - **Author / org:** Addy Osmani
> - **Type:** article
> - **Date:** 2026-01-13
> - **URL:** https://addyosmani.com/blog/good-spec/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text read (images and the single- vs. multi-agent comparison table only partly rendered). Sources the post cites (the GitHub study of 2,500+ agent files, Spec Kit docs, the "curse of instructions" study) were not opened from here.
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
Osmani gives five principles for specs that agents can use without drowning in context. The one most relevant to a new product is the first: **start a project with a concise high-level brief** (goal plus a few core requirements) and let the agent expand it into a detailed `SPEC.md` in a read-only plan mode, asking clarifying questions, which the human then reviews; "the spec becomes the first artifact you and the AI build together". He recommends structuring it like a PRD and covering **six core areas** (commands, testing, project structure, code style, git workflow, boundaries), using **three-tier boundaries** (Always / Ask first / Never), splitting work into small modular tasks, and treating the spec as a versioned, living document verified by tests. It is a practitioner synthesis rather than primary research, but it shows the converging shape of a greenfield brief → spec → tasks flow.

## Detailed notes

### 1. Start with a high-level vision and let the AI draft the details
- Begin with a clear goal statement and a few core requirements, treated as a **"product brief"**; let the agent generate the elaborate spec. Exception: when you already have very specific technical requirements.
- Practical approach: prompt the agent to draft a specification (objectives, features, constraints, step-by-step plan) from a high-level description; the draft typically has overview, features, stack suggestions and data model. Review and correct it before any code.
- **Plan Mode** (read-only) for this phase: the agent explores, drafts the spec, asks clarifying questions, and reviews the plan for architecture, security and testing; exit plan mode only when nothing is open to misinterpretation.
- Save the approved spec (e.g. `SPEC.md`) in the repo; it persists between sessions like a PRD.
- Keep it goal-oriented: who is the user, what do they need, what does success look like; the "how" comes later.

### 2. Structure the spec like a PRD (or SRS)
- **Six core areas**, attributed to GitHub's analysis of more than 2,500 agent configuration files: (1) **commands** with full flags, early in the file; (2) **testing** (how to run, framework, location, coverage); (3) **project structure**; (4) **code style** (one real snippet beats paragraphs); (5) **git workflow** (branches, commits, PR rules); (6) **boundaries** (what never to touch). "Never commit secrets" is reported as the single most common helpful constraint in that study.
- Example skeleton: project overview, tech stack (e.g. React/TypeScript/Vite, Node/Express, PostgreSQL/Prisma), commands, structure, boundaries.
- Describes Spec Kit's gated flow (specify → plan → tasks → implement): specify is about users, journeys and success, not stack; plan is where stack, architecture and constraints enter.

### 3. Break tasks into modular prompts and context
- Too many instructions at once lowers adherence (cites a "curse of instructions" study). Feed one focused task with only the relevant spec section; split large specs (e.g. backend vs. frontend); keep an extended table of contents / summary of the spec in context; use subagents per spec area; run parallel agents only for truly independent work (start with 2–3).

### 4. Build in self-checks, constraints and human expertise
- **Three-tier boundaries**: Always (proceed without asking, e.g. run tests before commits), **Ask first** (e.g. schema changes, new dependencies, CI/CD changes), Never (e.g. commit secrets, edit vendor directories, remove a failing test without approval).
- Self-verification prompts, conformance suites (attributed to Willison) as language-independent contracts, and human review of critical paths (quotes Willison's rule of not committing code he couldn't explain).

### 5. Test, iterate and evolve the spec
- Test after each milestone; when the spec turns out wrong, update the spec and re-sync the agent; commit the spec with the code; use cheaper models for drafts and stronger ones for planning; log agent actions; carry lessons into the next spec.
- Pitfalls: vague prompts, overlong context without summarisation, skipping review, missing the six areas.

## Key quotes
- "Kick off your project with a concise high-level spec, then have the AI expand it into a detailed plan." (§1)
- "The spec becomes the first artifact you and the AI build together." (§1)
- "Context length is not a substitute for context quality." (Avoid common pitfalls)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-008: interview first, then build in a fresh session; Spec Kit caps open questions | Osmani recommends read-only plan mode where the agent asks clarifying questions before execution; does not cap the number of questions | ✅ consistent (no cap given here) |
| I-011 / F-003: risk-tiered approvals | Three-tier boundaries (Always / Ask first / Never) inside the spec, with schema, dependency and CI changes as "Ask first" | ✅ consistent; a per-app, in-repo form of the same idea |

## Relevance to our framework
- **(a) Idea to first spec:** the founder writes (or dictates) a short **brief**; the agent drafts `SPEC.md` in a read-only planning session, asks clarifying questions, and the human approves. This is the greenfield version of F-008's Spec route and needs no new machinery: one skill plus plan mode.
- **(b) Stack and scaffold:** the "six core areas" are a ready checklist for what a stack pack's scaffold must write into the new repo's agent file (commands, tests, structure, style, git workflow, boundaries). A scaffold that fills all six makes the app agent-ready on day one.
- **(c) First deploy and handover:** the three-tier boundaries let the new app carry its own approval rules from the start (e.g. schema, dependency and CI changes = Ask first), which maps onto our risk tiers and readiness levels when the app is onboarded into the normal lanes. Commit the spec with the code so later delta specs have a base.
