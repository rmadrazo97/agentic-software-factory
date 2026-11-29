# Superpowers (obra): the `brainstorming` skill (size the work, short vs. full design doc, builder check, hard gate) and `writing-plans`

> **Source record**
> - **ID:** S-180
> - **Author / org:** Jesse Vincent (`obra/superpowers`, Claude Code plugin and skill library)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** plugin version 7.0.2; default-branch commit `22f0b463e7a5e579904dd6211a520321035526f7` of 2026-11-03
> - **URL:** https://github.com/obra/superpowers (files read: `skills/brainstorming/SKILL.md`, `skills/brainstorming/builder-check-prompt.md`, first 60 lines of `skills/writing-plans/SKILL.md`; skill list)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for `brainstorming/SKILL.md` and `builder-check-prompt.md`; 🟡 `writing-plans` read in part (scope, file structure, task sizing, plan header); `visual-companion.md` and the execution skills not read
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short quotes only (the repository is MIT-licensed)

## Summary
Superpowers is a pure-skills methodology: no CLI, just SKILL.md files the agent is told it must use. Its `brainstorming` skill is the most carefully argued "how much to ask" prompt in this batch. It opens with a triage question, **"what do I actually know?"**: if everything that matters is in the request ("make the icon cornflower blue"), just do it; otherwise start a conversation. It looks at the code before asking, asks **one question at a time and only when the answer would change what gets built**, gets the person *describing* (open questions, no options) until it knows *why*, then lays out 2–3 concrete approaches with a recommendation. It then **sizes the work** (small change → a short design doc; project → a full written design), runs a **builder check** (a fresh subagent reads the design as a builder who can't ask the author and lists only the questions where a wrong guess would matter), and enforces a **hard gate**: nothing is built until the person approves the design doc. Only then does `writing-plans` turn it into bite-sized, test-first tasks.

## Detailed notes

**Entry triage**
- Two cases: everything that matters is in the request → do it and say what you did; something non-trivial is missing → start the conversation.
- Before implementing, in order: lay out approaches and have the person pick; write the design doc (short or full); get approval; invoke `writing-plans`.
- If nothing is open and there's one sensible way, steps 1–3 collapse into the first message (echo + short design + ask for approval).
- If the person didn't ask for brainstorming, the first message ends with a light offer to "just dive in"; if accepted, the skill ends after stating any significant how-it-gets-made choice in one line.

**Asking questions**
- "Look before you ask": read referenced material and code until you can explain how things work today and what the change touches; never ask what the project already answers or reopen settled decisions.
- First message for a detailed request: ~200 words echoing the request (what, who for, why), what was found, any constraint or cheaper path, then one question about the why (if unknown) or about the open choice that would change the build most, with options sketched and a pick.
- Ask only when the answer changes what gets built and nothing answers it; otherwise state your call and reason as a correctable proposal. Process choices are always the agent's.
- Until the why is known: open questions without example answers ("options steer"). After: named choices with trade-offs and a recommendation.
- Read from how they talk whether they want to make the technical choices; someone talking outcomes hands over the how.
- "Ground to cover" (not a script): what kind of thing and what makes it special; why now and what success looks like; goals, non-goals and **anti-goals** (failure even if it technically works); prior art; current state; details they care about.
- Play back understanding in 200–300-word chunks as parts become clear; mark what the person said vs. what the agent filled in.
- Offer a throwaway **spike** when building is the cheapest way to learn; keeping it is a new request that goes back through the gate.

**Sizing and the design doc**
- After an approach is picked, state the size in plain words (the person can override): small change → short doc (what you already covered, written down); project → full written design. If it grows mid-task, stop and step up a size; if it's several independent projects, split and order them.
- Full design covers: intent and why; goals, non-goals, anti-goals; constraints; approaches considered with trade-offs and the pick; the parts of the how the person decided; what's left to the builder. Saved to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` and committed.
- **Builder check** (projects only): a fresh subagent plays "a talented [domain] builder" who can't talk to the author, and reports only questions "where you'd have to guess and a wrong guess would matter", ranked. The agent sorts them into answered-already (fill in), minor (decide and mark as its call), and theirs (one message to the person, most important first). That is the only extra question round.
- Approval: an explicit HARD-GATE; building includes code, scaffolding, installing dependencies and invoking implementation skills. "They said 'sounds good' to the idea" is listed as a red flag: approval covers only what was shown.

**`writing-plans`**
- Written for an engineer who hasn't seen the codebase or spec: decide and document files, names, signatures, values from the spec and the tests that prove each task; leave idiomatic coding to them.
- Scope check: multiple independent subsystems → separate plans. File-structure map before tasks. A task is "the smallest unit that carries its own test cycle and is worth a fresh reviewer's gate". Steps are single checkable actions (write failing test, run it, implement, run, commit). Plans saved under `docs/superpowers/plans/`.
- Acceptance is expressed as tests inside each task rather than as a separate acceptance-criteria section.

**Sync with code**
- None in these skills: the design doc and plan are dated, committed records of intent, not living specs.

**Framework vs. content**
- 100% content: Markdown skills plus a session hook that tells the agent to use them.

## Key quotes
- "You build what you believe your human partner wants, and that belief is usually thinner than it feels." (brainstorming, opening)
- "Ask a question only when the answer would change what gets built and neither the request nor the project answers it." (The Conversation)
- "Options steer. Ask them to describe it first." (Red Flags table)
- "Nothing gets built until your human partner approves the design doc" (HARD-GATE)
- "Report only the questions you'd still need answered before you could plan this well" (builder-check-prompt.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q1 brief: nothing for trivial changes, a few questions for medium, a formal spec for large | "What do you actually know?" triage → do it; otherwise questions; then small change → short design doc, project → full design with builder check | ✅ confirmed (three levels, chosen by the agent, overridable by the person) |
| S-028 / S-002: specs must be good enough that a builder doesn't need to come back | The builder check tests exactly that with a fresh subagent | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** adopt the opening triage literally ("is everything that matters in the request?") as the first classifier question, then the two-size rule (small change vs. project) with "step up a size if it grows" and "split independent projects".
- **(b) How much to ask:** the decision rule "ask only if the answer changes what gets built and nothing already answers it; otherwise propose your call with a reason" is the cleanest statement of "exactly as much detail as the class needs". The builder check is an automatic **stopping test** for large specs: when a cold builder has no material questions, stop asking.
- **(c) Spec format and approval:** the full design's section list (intent/why, goals/non-goals/**anti-goals**, constraints, approaches with trade-offs, decided how, what's left to the builder) plus an explicit hard gate; approval covers only the written doc. We would add acceptance criteria / validation contract, which these skills leave to the plan's tests.
- **(d) Packaging:** proof that the whole intake-to-plan process can be content only; the builder-check subagent prompt is a reusable 20-line file.
