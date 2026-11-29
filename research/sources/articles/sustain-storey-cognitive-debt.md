# How Generative and Agentic AI Shift Concern from Technical Debt to Cognitive Debt (+ "What I'm Hearing About Cognitive Debt (So Far)")

> **Source record**
> - **ID:** S-148
> - **Author / org:** Margaret-Anne Storey (Professor of Computer Science, University of Victoria; Canada Research Chair in Human and Social Aspects of Software Engineering), personal blog
> - **Type:** article (two blog posts)
> - **Date:** 2026-02-09 and 2026-02-18
> - **URL:** https://margaretstorey.com/blog/2026/02/09/cognitive-debt/ + https://margaretstorey.com/blog/2026/02/18/cognitive-debt-revisited/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both posts). Her related arXiv paper (2603.22106, "From Technical Debt to Cognitive and Intent Debt") was found in search but not read
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted, "All rights reserved")

## Summary
Storey argues that with generative and agentic AI the bigger risk is not technical debt in the code but **cognitive debt** in people: the gap between how a system has evolved and the team's shared understanding of how and why it works and can change. Drawing on Naur's "programming as theory building", she describes a student team that, by week 7 or 8, could not make simple changes because nobody could explain the design anymore. She proposes concrete team policies (one human fully understands each AI change before it ships, record the "why", regular rebuild-understanding checkpoints) and warning signs to detect the debt early. The follow-up post collects practitioner mitigations (stricter review, intent-capturing tests, continuously updated design docs, disposable prototypes) and notes that heavier review burden is one of the costs. S-014 (Osmani) cites her student example; this record covers her own posts and their countermeasures.

## Detailed notes
**Post 1 (2026-02-09).**
- Technical debt is usually framed as a property of the code. Cognitive debt is the debt from going fast that "lives in the brains of the developers": even if agents write easy-to-read code, people may lose track of what the program should do, how intentions were implemented and how to change it.
- Naur: a program is a theory in developers' minds, usually distributed across many people.
- Student-team example: they first blamed messy code and poor architecture, but the real problem was that nobody could explain the design decisions or how parts fit together; the shared theory had fragmented.
- Brooks: adding more agents may add coordination overhead, invisible decisions and cognitive load. Agents *can* help by summarizing what changed and how, but human memory and working capacity remain the limit. Avoiding Kent Beck's "make the hard change easy" work leads to cognitive debt.
- A Future of Software Engineering Retreat breakout (Fowler/Thoughtworks) discussed slowing down and using pair programming, refactoring and TDD to address both kinds of debt.
- **Concrete team practices:** recognize that speed without understanding is unsustainable; establish mitigation policies, e.g. require that **at least one human fully understands each AI-generated change before it ships**; **document why, not just what**; hold **regular checkpoints** (code reviews, retrospectives, knowledge-sharing) to rebuild shared understanding.
- **Warning signs:** hesitation to change code for fear of side effects; reliance on tribal knowledge held by one or two people; the system feeling like a black box.
- Open research questions: how to measure it, which practices prevent it, how it scales across distributed and open-source teams.

**Post 2 (2026-02-18).**
- Refined definition: the accumulated gap between a system's evolving structure and a team's shared understanding of how and why it works and can be changed.
- Pain shows up as: loss of confidence when changing code, **heavier review burden**, debugging friction, slower onboarding, stress and fatigue (citing Khare on AI fatigue, Yegge on burnout, Vella).
- Repayment (Fowler: like technical debt it must be repaid) means restoring a distributed theory: capturing intent, rationale, key constraints and how the architecture supports change, across people, docs, tests, conversations, tooling and increasingly AI agents.
- Pushback ("this is just engineering discipline": specs, reviews, tests, architecture docs) is accepted in principle, but AI lowers the cost of producing structure, so structure evolves faster than understanding; even disciplined teams must throttle or reshape practices. Specs and documents only help if they are living artifacts teams actively use.
- **Reader mitigations:** more rigorous review; tests that capture intent; continuously updated design documents; treating prototypes as disposable; using AI to lower the cost of these practices and to support cognitive tracking, dependency management and explanation.

## Key quotes
1. "Technical debt lives in the code; cognitive debt lives in developers' minds" (post 1)
2. "velocity without understanding is not sustainable" (post 1, concrete practices)
3. "They had accumulated cognitive debt faster than technical debt, and it paralyzed them." (post 1, student example)
4. "Specifications and documents are not sufficient if they are not living artifacts that teams actively engage with." (post 2)
5. "As AI reduces technical friction, shared understanding may become the bottleneck on performance." (post 2, closing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-014 (Osmani) cites Storey's student team that "could no longer make simple changes" by week seven | Storey says "by weeks 7 or 8" the team could no longer make even simple changes without breaking something | ✅ confirmed (minor: "weeks 7 or 8") |
| S-014: Osmani equates comprehension debt with "cognitive debt" | Storey defines cognitive debt as the team's lost shared theory, distributed across people, docs, tests and agents | ✅ consistent; Storey's framing is team-level and adds countermeasures |

## Relevance to our framework
- **(a) Deciding human vs. auto:** auto-merge is only safe for changes that **don't move the system's "theory"**: design decisions, new modules, cross-cutting patterns and changed constraints should always route to a human, even when tests pass and the risk score is low. Detecting "this PR introduces a new concept or decision" is a routing signal of its own.
- **(b) Learning criteria:** use her warning signs as team-level health checks in the factory's periodic retrospectives (fear of change, single-person knowledge, black-box feeling); worsening signals should tighten autonomy for the affected area.
- **(c) Keeping review sustainable without growing cognitive debt:** (1) every auto-merged change still writes the **"why"** into a decision log or ADR the agent maintains; (2) a recurring **"rebuild understanding" digest** (weekly walkthrough of what autonomous lanes changed and why) replaces line-by-line review for low-risk work; (3) a named human per area who understands each change that shipped there, consistent with F-003's accountable-human rule; (4) intent-capturing tests and living specs as the durable carriers of the theory.
