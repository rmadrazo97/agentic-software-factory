# Learning an expert's work by watching it: Contextual Inquiry (Holtzblatt & Beyer), "Cognitive Apprenticeship: Making Thinking Visible" (Collins, Brown & Holum) and "On Pair Programming" (Böckeler & Siessegger)

> **Source record**
> - **ID:** S-555
> - **Author / org:** Karen Holtzblatt and Hugh Beyer ("Contextual Design", The Encyclopedia of Human-Computer Interaction, 2nd ed., Interaction Design Foundation); Allan Collins, John Seely Brown and Ann Holum (American Educator, AFT); Birgitta Böckeler and Nina Siessegger (martinfowler.com)
> - **Type:** articles (encyclopedia chapter, journal article, practitioner article)
> - **Date:** IxDF chapter undated (2nd edition, read 2026-11-30); Collins et al. Winter 1991; Böckeler & Siessegger 2020-01-15
> - **URL:** https://ixdf.org/literature/book/the-encyclopedia-of-human-computer-interaction-2nd-ed/contextual-design (+ https://www.aft.org/node/18441, https://martinfowler.com/articles/on-pair-programming.html)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: all three read through a summarising fetcher; the IxDF chapter's contextual-inquiry section was the focus, other sections skimmed. The IxDF page states no content licence
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (copyrighted)

## Summary
Humans have long practice at "shadowing" an expert, and three traditions agree on what makes it work. **Contextual Inquiry** treats the worker as the **master** and the observer as an **apprentice**, watching real work in its real setting for a few hours, because experts cannot fully describe habitual work out of context: they become aware of it "in the doing"; observer and worker build **a shared interpretation** together. **Cognitive apprenticeship** says that in knowledge work the expert's process is **invisible**, so it must be made visible through modelling, coaching and scaffolding, and through **articulation** and **reflection**. **Pair programming** applies both daily in software: thinking aloud, strong-style expert–novice pairing, onboarding by doing, with warnings about exhaustion, power dynamics and vulnerability. For an agent that shadows a senior developer, the lessons are that the expert must be a **partner who explains and validates**, not a subject who is watched, and that the valuable output is the **articulated reasoning**, not the raw activity stream.

## Detailed notes

### Contextual Inquiry (Holtzblatt & Beyer)
- Purpose: learn who users are and how they work day to day; users often can't say what they do or why, because the work has become habitual and knowledge is **tacit** (citing Polanyi: aware "in the doing").
- Format: one-on-one field interviews in the workplace, watching work as it happens and asking about it as it unfolds; no preformed question list.
- **Master/apprentice:** the user is the master; the interviewer learns as an apprentice would, while the work is ongoing.
- **Partnership:** interviewer and user jointly build "a shared interpretation of the work"; the interviewer proposes interpretations and the user corrects them in the moment.
- **Bounded:** interviews are restricted to a few hours, not days or weeks, and both sides know the purpose.

### Cognitive Apprenticeship (Collins, Brown & Holum, 1991)
- Traditional apprenticeship works because the apprentice can **see** the work; in schooling (and cognitive work generally) the processes of thinking are invisible.
- Six methods: **modelling** (expert performs while learners observe the process), **coaching** (hints and feedback while the learner works), **scaffolding** then **fading** (support withdrawn gradually), **articulation** (learner puts knowledge and reasoning into words), **reflection** (compare one's process with an expert's), **exploration** (pose and solve own problems).
- Examples: reciprocal teaching (reading), cue cards for writing, Schoenfeld's maths problem solving.

### On Pair Programming (Böckeler & Siessegger, 2020)
- Benefits: daily spread of technology and domain knowledge, fewer silos, onboarding by doing; pair on the new joiner's machine; an onboarding checklist ticked off as topics arise.
- **Strong-style pairing:** an idea must pass through someone else's hands to reach the computer; the experienced person navigates, the novice drives; roles shift as knowledge transfers.
- **Think out loud:** the driver narrates; explaining aloud tests whether one's understanding holds.
- Challenges: pairing is exhausting (breaks, about six pairing hours a day at most); **power dynamics** (junior/senior, keyboard hogging, staying in teaching mode); it requires **vulnerability** (sharing what you don't know).

## Key quotes
1. "a shared interpretation of the work" (Holtzblatt & Beyer, Contextual Inquiry)
2. "field interviews are restricted to a few hours, not days or weeks" (Holtzblatt & Beyer)
3. "In schooling, the processes of thinking are often invisible to both the students and the teacher." (Collins, Brown & Holum)
4. "Articulation involves any method of getting students to articulate their knowledge, reasoning, or problem-solving processes." (Collins, Brown & Holum)
5. "To pair requires vulnerability. It means sharing all that you know and all that you don't know." (Böckeler & Siessegger)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Junior and non-engineer learning modes (F-003 implication 6, I-012) | Cognitive apprenticeship and strong-style pairing describe scaffolding and fading of support as the learner grows | ✅ compatible; gives a vocabulary |

## Relevance to our framework
- **Planes:** people and operating model (how a senior's practice becomes a production line), learning.
- **What it adds:** the human practice says observation alone misses the "why": tacit knowledge only surfaces when the expert **articulates** while working and **validates** the observer's interpretation. An agent watching keystrokes would capture the what, not the why, and would be surveillance rather than apprenticeship.
- **(a) Pattern:** master/apprentice with joint interpretation: the expert works normally with the agent, narrates decisions, and at the end the agent proposes its interpretation ("here is the workflow I saw, and why you did step 3") for the expert to correct; time-boxed, purpose known to both.
- **(b) Lightest adoption:** a `shadow` session is an ordinary `factory start` session in which the person opts in, works and thinks aloud in the chat; at the end the agent drafts the skill with a "why" per step, and the person edits it before it becomes a factory-change proposal (S-551). The person, not the factory, decides when shadowing starts and stops. Fading maps onto existing contributor levels: as a skill proves itself on live items, the lane that uses it can move up a tier by a human-merged change.
- **(c) Values:** *everyone builds* (any expert, including non-engineers, can be the master), *protect human attention* (bounded sessions, not continuous watching), *autonomy inside bounds* (the skill earns autonomy through evidence). The power-dynamics warning is a design constraint: shadowing must never be something a manager runs on a report.
