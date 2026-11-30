# The Work Behind Delegation: A Framework for Supervising AI Coding Agents

> **Source record**
> - **ID:** S-573
> - **Author / org:** Yeon Su Park, Nadia Arvi, Hae Ri Lee, Sehoon Lim, Qianou Ma, Juho Kim (School of Computing, KAIST, and co-authors)
> - **Type:** paper (folder: `papers/`)
> - **Date:** 2026-09-21 (arXiv)
> - **URL:** https://arxiv.org/abs/2609.24234 (HTML: https://arxiv.org/html/2609.24234)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract, introduction, framework (§5), demands and strategies (§7) and the first design implications read; method details, the rest of the discussion and appendices skimmed
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
From observing 19 experienced developers working with coding agents and having them draw their supervision workflows, the authors adapt Sheridan's supervisory-control model into seven stages: **Plan, Monitor, Wait, Review, Teach, Manual Fix, Update Assets**. They then code 102 Reddit threads (12,912 comments from r/ClaudeCode, r/codex and r/ExperiencedDevs, May to August 2026). Three demands cut across stages: keeping agent work aligned with intent, enforcing quality beyond "it works", and maintaining understanding of agent-written code. Three strategies manage them: **concentrate effort in planning** (a good plan lets the person move from Monitor to Wait and supervise other agents), **distribute supervision to other agents and hooks** (separate reviewers by focus or by model provider; a hook fires every time, unlike guidance in a prompt), and **externalize repeated supervision into assets** (linters, MISTAKES.md, wrap-up files that record "what's going on and next steps" for when you return).

## Detailed notes
**Stages.** *Plan* (goal, requirements, constraints, success criteria, approach; often refined with the agent; the plan is also the agent's instruction). *Monitor* (reading reasoning, commands, diffs as they happen) and *Wait* (agent runs unattended; developers plan and launch other agents, or do unrelated work); the two alternate. *Review* (separate from Monitor: tests, diffs, using the feature; looks for the gap between intent and result; repeated passes). *Teach* (corrective follow-up prompts) or *Manual Fix* (do it yourself when faster). *Update Assets* (optional: AGENTS.md, docs, shared rules).

**Demands.** Alignment: agents change criteria, assume, expand scope, stall; review checks for over-complexity and unrequested extra work ("sneaking in extra work"); repeated corrections cause "scope drift over long sessions". Quality: working code can still be "lazy, sloppy, repetitive, and overly defensive"; duplicate/dead-code checks. Understanding: reading code and reasoning to keep a mental model; coding the tricky architectural parts by hand.

**Strategy 1, plan.** Stress-test plans with AI or a second model; planning skills that interview the developer; state non-goals; a "change contract" (allowed files, expected behavior, what not to touch); examples, diagrams or pseudocode; break work smaller than you would by hand; a one-line definition of done ("done = this test passes and nothing outside file X changes"); keep the plan visible (separate branches, re-pinning the goal).

**Strategy 2, distribute.** Agents watch for stuck agents; one agent reviews another; reviewers separated by provider or by focus (security/data loss, test gaps, over-engineering); hooks run the narrowest relevant test after each edit; a relay between two agents that "default freezes" and alerts the human on anything odd. Humans review after agent review. Retained supervision: surgical edits by hand; periodically rewriting one risky function without the agent "to keep the map in my head".

**Strategy 3, assets.** "if I catch myself repeating the same instruction to the agent, that's not a prompting problem, that's a missing hook"; a linter written after tiring of the same review comments; MISTAKES.md; milestone retros that update skills; feature documents without implementation detail; a wrap-up skill writing current state and next steps to a file.

**Design implications (first part).** Agents should preserve developer intent through execution and reflect project-specific quality preferences, to lower supervision effort.

## Key quotes
- "During Wait, some developers shift to supervising agents on separate tasks, while others turn to unrelated activities." (§5)
- "if I catch myself repeating the same instruction to the agent, that’s not a prompting problem, that’s a missing hook." (Reddit developer, §7.2.3)
- "a hook is code; it fires every time whether the model thinks it’s relevant or not." (Reddit developer, §7.2.2)
- "done = this test passes and nothing outside file X changes." (Reddit developer, §7.2.1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Value 5 (safe by structure): rules hold by structure, not by prompts | Practitioners prefer hooks over written guidance because guidance is deprioritized as context fills, while a hook always fires | ✅ consistent (practitioner evidence) |

## Relevance to our framework
Supplies a vocabulary for attended work in lane C and evidence on what makes a session safe to leave running.
- **(a) Pattern:** *plan until you can Wait*: a plan with a change contract (allowed files, non-goals) and a one-line definition of done is what lets a person stop monitoring and run another agent; *wrap-up file* for re-entry; *repeated correction becomes a hook or linter*.
- **(b) Lightest adoption:** add "allowed paths" and "done when" fields to the brief template (they also feed the item's isolation and the gates); a wrap-up skill that writes `progress.md` in the item's branch at session end (same artifact as S-567's compaction and S-569's resume need). Agent-on-agent review and hooks are already gate/skill territory.
- **(c) Values:** serves *safe by structure* (5), *protect human attention* (8) and *thin by default* (1: two brief fields and a skill, no new kind).
