# Dynamic planning with agents (+ Cursor docs: "Plan Mode" and help page "Plan mode")

> **Source record**
> - **ID:** S-168
> - **Author / org:** Denzil Bernard & Diggory Rycroft, Cursor (blog); Cursor docs team (docs and help pages)
> - **Type:** article (company blog + product docs) (folder: `articles/`)
> - **Date:** 2026-01-30 (blog); docs pages undated, current as retrieved
> - **URL:** https://cursor.com/blog/dynamic-planning-agents ; https://cursor.com/docs/agent/plan-mode (read as `.md`) ; https://cursor.com/help/ai-features/plan-mode (read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of all three pages read
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Cursor's Plan Mode is a five-step loop: the agent asks clarifying questions, researches the codebase, drafts an editable plan file, executes while ticking off tasks, and revises the plan (revert and rerun rather than patching). The docs give an explicit **when-to-plan rule**: plan for complex features with several valid approaches, work touching many files or systems, unclear requirements, and architectural decisions; for quick or familiar tasks, go straight to Agent mode. Cursor also **suggests Plan Mode automatically when the prompt contains keywords that indicate a complex task**. The blog argues that a frozen spec is the wrong shape for agents: the plan should be "lightweight for quick tasks" or "a longer-lived, canonical artifact", saved as version-controlled files in `.cursor/plans/`, and teams should define their planning structure (formal spec-driven or light) **as Agent Skills** rather than as a fixed process.

## Detailed notes

### Docs: Plan Mode
- What it does: creates detailed implementation plans before code; agent "researches your codebase, asks clarifying questions, and generates a reviewable plan you can edit before building".
- Entry: Shift+Tab rotates modes; "Cursor also suggests it automatically when you type keywords that indicate complex tasks."
- Flow: (1) clarifying questions, (2) codebase research, (3) comprehensive plan, (4) user edits via chat or markdown, (5) click Build.
- Plans save in the home directory by default; "Save to workspace" moves them into the repo for reference, team sharing and documentation.
- When to use: complex features with multiple valid approaches; tasks touching many files or systems; unclear requirements needing exploration before scope is known; architectural decisions. "For quick changes or tasks you've done many times before, jumping straight to Agent mode is fine."
- Starting over: when the build misses, revert, make the plan more specific, rerun; "often faster than fixing an in-progress agent". For larger changes spend extra time on a precise, well-scoped plan: "The hard part is often figuring out **what** change should be made."

### Blog: Dynamic planning with agents
- Framing: Waterfall needed heavy documents because changes were slow; Agile cut paperwork because iteration was cheap; agents need their own style that gives upfront direction while staying "alive and grounded in real work", not a gated process "that freezes intent too early".
- Agents stay on track when they expand the problem into clear language, ask questions and outline the path before code; "The plan becomes part of the loop": updated as the agent discovers constraints and as the user refines intent.
- The five steps contrasted with older methods: clarifying questions (SDD moves this to a formal requirements step; Plan Mode lets the agent drive it), research (folded into reasoning rather than a separate design phase), drafting (SDD freezes a fixed spec; Plan Mode keeps it editable), executing (planning and implementation are one process), revising (the plan is the reset point).
- Plans save as version-controlled files in `.cursor/plans/`.
- **Flexible planning primitives:** "You can use Agent Skills to define the planning structure your team prefers"; some teams encode a formal spec-driven workflow as a skill, others lighter evolving plans; "Any fixed process will age quickly."
- Looking ahead: longer runs, persistent context, subagents, multiple developers in one session watching the plan evolve.
- No numeric threshold for when to plan is given.

## Key quotes
1. "It can stay lightweight for quick tasks, or become a longer-lived, canonical artifact." (blog, How Cursor designs planning)
2. "Cursor also suggests it automatically when you type keywords that indicate complex tasks." (docs, Plan Mode)
3. "For quick changes or tasks you've done many times before, jumping straight to Agent mode is fine." (docs, When to use Plan Mode)
4. "You can use Agent Skills to define the planning structure your team prefers, and the agent will follow that structure consistently." (blog, Flexible planning primitives)
5. "Instead of patching behavior with follow-up prompts, teams can revert the work, refine the plan, and run it again." (blog, Revising the plan)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1) lists "Cursor plan mode" as a triage example | Confirmed: explicit when-to-plan criteria plus keyword-triggered suggestion of Plan Mode | ✅ confirmed |
| ADR-0003 direction: process as content, not framework code | Cursor recommends encoding the planning structure as Agent Skills rather than a fixed process | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** reuse Cursor's four "plan" signals as the medium/large classifier: several valid approaches, many files or systems, unclear requirements, architectural decision. Keyword-triggered suggestion is a cheap first-pass classifier that only *suggests* the planning path.
- **(b) How much to ask:** familiar or quick tasks → no questions; otherwise the agent drives clarifying questions *before* research and drafting. The plan is the reset point: when output misses, refine the plan and rerun rather than steer mid-run.
- **(c) Spec format and approval:** a single editable markdown plan, checked off during execution and stored in the repo (`.cursor/plans/` style) so it is reviewable and versioned; the human approves by pressing Build. One artefact that scales from light to canonical, rather than separate templates per size.
- **(d) Skills and markdown:** direct support for our approach: define the factory's planning structures (light plan vs formal spec) as skills the agent follows, so the process can change as models improve without code changes.
