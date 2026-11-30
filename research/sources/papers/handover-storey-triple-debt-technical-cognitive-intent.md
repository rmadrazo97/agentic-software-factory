# From Technical Debt to Cognitive and Intent Debt: Rethinking Software Health in the Age of AI

> **Source record**
> - **ID:** S-427
> - **Author / org:** Margaret-Anne Storey (University of Victoria)
> - **Type:** paper (arXiv preprint, essay-style article)
> - **Date:** 2026-03-23 (v1)
> - **URL:** https://arxiv.org/abs/2603.22106 (PDF read: https://arxiv.org/pdf/2603.22106)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (v1, 8 pages)
> - **Cited in:** —
> - **Agenda:** Q6, Q20
> - **Content policy:** notes only (licence: CC BY 4.0 per the arXiv listing, so longer quotation would be allowed with attribution)

## Summary
Storey turns her cognitive-debt blog posts (S-148) into a **triple debt model** of software health. *Technical debt* lives in code and limits how a system can change; *cognitive debt* lives in people (the team's shared "theory of the system", after Naur, S-422) and limits how a team can reason about change; *intent debt* lives in non-code artefacts (goals, constraints, rationale) and limits whether the system still does what it was meant to and whether humans *and agents* can evolve it. Generative AI may *reduce* technical debt while *accelerating* the other two, because it removes the friction that used to force understanding and accepts under-specified intent. She gives diagnostic signals for each debt, concrete practices (walkthroughs where people explain code they did not write, post-mortems, deliberate on- and offboarding, reimplementation, ADRs, executable intent), and a warning against "automating understanding" by having AI generate documentation nobody works through. For our handover question it is the most direct current framework: a handover must pay down cognitive and intent debt, not only deliver artefacts.

## Detailed notes
**Opening case.** Student team, week eight: simple changes broke things; they blamed technical debt, but nobody could explain design decisions or how parts fit; rationale was never written down. They had accumulated cognitive and intent debt faster than technical debt.

**Three layers of a system.** (1) Goals and intent (requirements, constraints, objectives in specs, tests, docs); (2) code and structure (source, architecture, dependencies, deployment); (3) shared understanding (mental models across developers, architects, PMs, other stakeholders). No individual needs to understand everything; the team needs *sufficient shared* understanding for safe change.

**Cognitive debt.** A team-level, longitudinal property: erosion of shared understanding. Distinguished from individual "cognitive debt" (neural engagement, Kosmyna et al.) and from "comprehension debt" as framed in related work (Alakmeh et al. 2026; cf. S-014). Not new, but its *rate* and *invisibility* are. Writing code, even messy code, builds a partial mental model; accepting generated code may not.
- *Cognitive surrender* (Shaw and Nave 2026): adopting AI output with minimal scrutiny, distinct from rational *cognitive offloading* of a discrete task (linter, type checker). Surrender also inflates confidence when the AI is wrong, which keeps the debt invisible.
- It can be a deliberate trade-off (prototyping for feedback), but is hard to track at scale.
- **Signals:** resistance to change; changes with unexpected outcomes; slow or unpredictable onboarding despite documentation (docs describe *what*, not *why*); loss of transactive memory (who knows what), with people relying on private AI chats instead of shared practice; low bus factor.
- **Practices:** human code review and pairing (spread understanding, not only catch defects); **system walkthroughs where developers explain code they did not write**, for theory building rather than documentation; retrospectives and post-mortems to rebuild frayed models; deliberate communication during implementation, onboarding and **offboarding** to surface gaps (grounding, Clark 1991); **reimplementation** by an agent with different tests or design to rebuild understanding. Common theme: make implicit knowledge explicit *as part of the process*. AI can lower the cost of these practices but should not remove the human friction.

**Intent debt.** Absence or erosion of explicit rationale, goals and constraints. Overlaps with what practitioners call "context debt" for agents. McLuhan's "retrieval": AI revives older practices (specs, tests, domain knowledge, design rationale). Intent is best captured when decisions are made; recovering it later may be impossible (unlike technical debt).
- **Signals:** behaviour drift found late or in incidents; agents struggling (lots of clarification, technically correct but off-target solutions, more tokens and time than expected); non-functional constraints (performance, privacy, accessibility) known to few and forgotten.
- **Practices:** executable intent (BDD specs and tests written to capture purpose); decision and rationale records (ADRs, Nygard 2011, S-423) and DDD ubiquitous language; context artefacts for AI (skills, agent instructions, playbooks; Böckeler 2026) and AI-assisted intent capture from meetings. None replaces human decisions.

**Interactions.** Intent debt causes cognitive debt (newcomers can't form accurate models); cognitive debt causes technical debt (poor changes); technical debt amplifies cognitive debt. Distributed cognition (Hutchins): understanding is a property of people, artefacts and their interactions.

**Implications for practice.**
1. *Treat understanding as a deliverable:* budget time for walkthroughs, retrospectives and knowledge transfer during onboarding and offboarding.
2. *Intent-first workflows:* ADRs, specs, domain models, rationale, plans and acceptance criteria are what agents need too.
3. *Resist the automation of understanding:* AI-generated documentation can give the appearance of understanding without the cognitive work, and makes the debt harder to detect.
4. *Monitor the three layers together:* onboarding time, knowledge-concentration metrics, requirements coverage, audits of documented intent vs actual behaviour.

**Open debates she lists:** whether intent is worth documenting; whether AI can surface implicit knowledge or whether the value of documentation is the human understanding gained in writing it; whether cognitive debt is a risk or an acceptable strategy (managers have always trusted teams).

## Key quotes
1. "Technical debt makes systems harder to change. Cognitive debt makes systems harder to understand. Intent debt makes it difficult to know what the system is actually for." (Introduction)
2. "generative AI may reduce technical debt while simultaneously accelerating the accumulation of cognitive and intent debt." (The Hidden Cost of AI-Generated Code)
3. "system walkthroughs where developers explain code they did not write for the purpose of knowledge sharing and theory building" (Practices for Mitigating Cognitive Debt)
4. "This substitutes the appearance of understanding for the real thing and makes cognitive debt harder to detect." (Implications: Resist the automation of understanding)
5. "Treat understanding as a deliverable." (Implications for Practice)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision principle 6: "Comprehension artifacts are deliverables" (ADRs, docs, runbooks) | Storey says *understanding* is the deliverable; artefacts address intent debt, and auto-generated artefacts can hide cognitive debt | ⚠️ differs: artefacts are intent, not comprehension |
| Context design: agents draft `context/` by PR, owners certify by merging | Fits her "context artifacts for AI" practice; she warns that drafting by AI weakens the human understanding gained in writing | ⚠️ partial: the merge is a check, not proof of understanding |
| S-014 (Osmani): tests and specs are not sufficient | Consistent: executable intent helps intent debt, not cognitive debt | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** split handover into the three debts with a different remedy each: technical debt (gates, already covered), **intent debt** (decision records, specs, executable acceptance tests, `context/`: agents may draft them), and **cognitive debt** (walkthroughs where *client* people explain agent-written code, post-mortems, offboarding conversations: agents may not substitute). Watch the signals she lists as exit risks.
- **(b) Lightest adoption:** (1) a **teach-back walkthrough** per app before exit: a client owner explains a recent agent-written change and a decision record to us, and gaps become `context/` gap requests (the existing raise path); (2) reuse service numbers the context design already computes (review rounds, reverts, failed checks per path) plus onboarding time as cognitive-debt signals in the handover report. No new component; the walkthrough is a meeting with a checklist in the core skill.
- **(c) Values:** serves **9 The client owns it** by making "understand" testable, and **5 Safe by structure** in spirit (intent captured where agents can read it). Strains **8 Protect human attention** (walkthroughs cost hours) and challenges our agent-drafted context: drafting by agents is fine for intent, but certifying by merge must not be counted as understanding. It also tempers **6 Autonomy inside bounds**: more autonomous lanes mean faster cognitive-debt growth unless walkthroughs scale with them.
