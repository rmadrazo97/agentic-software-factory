# Grasping AI Reliance in Program Comprehension and Coding through the AIRELI Persona Taxonomy

> **Source record**
> - **ID:** S-428
> - **Author / org:** Tarek Alakmeh, Norman Anderson, Victoria Jackson, Guilherme Vaz Pereira, Umit Akirmak, Anthony Estey, Rafael Prikladnicki, André van der Hoek, Margaret-Anne Storey, Thomas Fritz (University of Zurich, University of Victoria, University of Southampton, PUCRS, UC Irvine)
> - **Type:** paper (ICPC 2026, Rio de Janeiro, 2026-04-12/13; DOI 10.1145/3794763.3794804)
> - **Date:** 2026-04 (preprint undated)
> - **URL:** https://aireli.hasel.dev/download/aireli-preprint.pdf (DOI: https://doi.org/10.1145/3794763.3794804, not opened)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (authors' preprint). Figures read only via their captions and the text that describes them
> - **Cited in:** —
> - **Agenda:** Q6
> - **Content policy:** notes only (the paper states a CC BY 4.0 licence, so longer quotation would be allowed with attribution)

## Summary
A controlled lab study (21 students, two realistic multi-file change tasks in a TypeScript web monorepo, ChatGPT GPT-4o allowed or not for the first task, no external help at all for the second "transfer" task) that asks what developers still *understand* when AI helps. Aggregated, AI and no-AI groups looked the same: similar completion and comprehension scores (0.59 vs 0.62). Looking at *how* people relied on AI revealed three personas: **self-sufficient** (understand, plan and execute alone), **understanding-gated** (understand and plan themselves, use AI to execute, verify everything) and **AI-steered** (AI plans and drives; the developer pastes). AI-steered participants (N=8) often finished with AI but none finished without it, scored about half on comprehension (0.36 vs 0.76 for understanding-gated), drew mostly wrong system sketches and had the lowest confidence. The authors' point for us: task success and time measure the AI, not the person, so "it got done" tells you nothing about whether anyone can maintain it; comprehension must be checked separately, e.g., with system sketches and explained change plans.

## Detailed notes
**Setup (§3).** 22 recruited, 21 analysed (CS bachelor and master students; 1.4 ± 1.9 years professional, 4.6 ± 3.7 years total experience). In-person, up to 2.5 h, GitHub Codespaces. T1 and T2: realistic registration and login changes coordinating frontend and backend in a larger codebase, each with acceptance criteria, a repo overview and a README. Random assignment: T1 with free-tier ChatGPT (GPT-4o, inline completion disabled) or with ordinary web resources only; T2 with no external help for anyone. After each task: an experience questionnaire and a comprehension questionnaire (multiple choice plus a **system sketch** of task-relevant components and their relationships, graded).

**Analysis (§4).** Per-participant case files (demographics, outcomes, comprehension, screen-recording observations, diffs, chat logs, self-reports), reflexive thematic analysis on three stages: understanding, planning, execution. Nine characteristics, e.g., *Strong Cartographer* (coherent mental model, clear sketch), *Disoriented Developer*, *Architecture Overloaded*, *Q&A-style Co-Piloter* (AI as tutor with verification), *High AI Use*, *AI Withdrawal Frustration*, *Instant AI Developer* (delegates immediately, copy-paste, shallow verification), *Novice*, *Expert*. Usage volume is not reliance: heavy use can coexist with low reliance if the developer stays in charge of understanding and validation.

**Results (§5).**
- Aggregate: 10 of 21 solved T1 (4 of 10 no-AI, 6 of 11 AI); only 3 solved T2 (1 AI-group, 2 no-AI). Comprehension 0.62 ± 0.26 (no AI) vs 0.59 ± 0.23 (AI): no major difference.
- *AI-steered* (N=8): 4 of 5 with AI finished T1; none finished T1 without AI and none finished T2. Comprehension 0.36 ± 0.18; 7 of 8 sketches incomplete or wrongly connected, most scoring 0 for relationships. Confidence for a similar change 1.88 ± 0.83 of 5, the lowest. "In the passenger seat."
- *Understanding-gated* (N=10): comprehension 0.76 ± 0.12, mostly full-score sketches, map-first approach; weaker execution (3 finished T1; almost none T2).
- *Self-sufficient*: the remaining participants (three, by subtraction) understood, planned and executed; AI, if used, was a speed-up.

**Discussion (§6).**
- Without a reliance lens, comprehension experiments mislead: "When comprehension is outsourced, there is little human comprehension left to examine."
- *Junior Developer AI Fallacy* (a hypothesis, not a confirmed long-term effect): early gains from AI-steered work on easy tasks are taken as lasting advantage; as complexity rises, AI suggestions degrade and outsourced planning and debugging limit transfer, so each new challenge starts from scratch. Mechanism: comprehension debt.
- For juniors: build a map of the relevant system first, draft the change plan before consulting AI (or justify every AI-drafted step), delegate only bounded sub-steps after the plan exists, with explicit verification criteria.
- For managers and teams: make reliance visible and coachable: capture code origin (chat logs, paste events, diffs), use the personas in onboarding and growth conversations, and **structure reviews so developers explain their change plan and show how suggestions were verified**.

**Threats (§7).** Students, not professionals; one stack and task type; chat assistant only, not agents; single session, so no evidence on long-term accumulation or repayment of comprehension debt; descriptive, not causal; prior expertise is a major factor.

## Key quotes
1. "traditional measures of program comprehension, such as task success or completion time, increasingly capture AI effectiveness rather than the depth of human understanding." (Abstract)
2. "AI-steered developers completed tasks quickly yet without meaningful comprehension." (Abstract)
3. "When comprehension is outsourced, there is little human comprehension left to examine." (§6.1)
4. "structuring reviews that require developers to explain their change plan and show how suggestions were verified." (§6.2)
5. "high AI usage can coexist with low reliance when the developer remains in charge of understanding and validation" (§4)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-073 / S-014: AI delegation lowers comprehension (Anthropic RCT, 50% vs 67%) | Here aggregate scores barely differ (0.59 vs 0.62), but reliance style splits them sharply (0.36 vs 0.76), matching S-073's delegation vs conceptual-inquiry patterns | ✅ consistent, with the nuance that the *pattern* of use matters more than access to AI |
| F-003: approval by the person who prompted a change is a risk | Supports it: an AI-steered prompter can finish a task with no accurate model of the change | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** an **understanding gate**: a human who will own code must be able to (1) sketch the relevant part of the system, (2) state the change plan, (3) say how it was verified, without the agent. Use it as the handover comprehension check, since task success and green checks measure the agent, not the client.
- **(b) Lightest adoption:** in the handover teach-back (S-427), ask each client owner to draw the system sketch for one area and explain one agent-written change's plan and verification, graded against `context/system-map.md` and the run's evidence by a person. For lane C (human hours) and junior or non-engineer levels (F-005), the PR template's existing human brief can ask the accountable human for one line of "plan and how I checked it", which costs little and leaves a trace. No new component.
- **(c) Values:** serves **9 The client owns it** (makes "understand" checkable) and **7 Everyone builds** (keeps learning paths for less experienced contributors rather than letting them become AI-steered). Strains **8 Protect human attention** slightly. Caveat: students and a chat assistant, not professionals with agents; treat numbers as indicative.
