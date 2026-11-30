# Stop Guessing, Start Asking: How AskUserQuestion Improves AI-Assisted Flutter Development

> **Source record**
> - **ID:** S-184
> - **Author / org:** Jorge Coca, VP of Engineering, Very Good Ventures (VGV), a Flutter and AI product development services firm
> - **Type:** article (company blog, "Insights")
> - **Date:** 2026-02-17 (page shows "Updated Nov 3, 2026")
> - **URL:** https://verygood.ventures/blog/stop-guessing-start-asking-how-askuserquestion-improves-ai-assisted-flutter-development/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (screenshots, including the skill file shown as an image, not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
A services firm's engineering lead explains how VGV uses Claude Code's AskUserQuestion tool to make the agent ask structured, multiple-choice questions before it writes code, and packages the interview as a skill that produces a "highly detailed spec file" for single-shot implementation. Its most useful contribution for us is an explicit **when to ask / when not to ask** list: interview for complex features with branching paths, ambiguous requirements and unfamiliar codebases; do not interview for simple unambiguous tasks, for exploratory "thinking out loud", or for trivial details a linter should decide. It builds directly on the interview prompt in S-183. Evidence is the author's experience; no metrics.

## Detailed notes
**What the tool does.** AskUserQuestion lets Claude pause and present options; the user picks, Claude asks the next question, and by the time it writes code "every major decision has been explicitly made by you". Example: "add authentication" leads to questions instead of an assumed username/password flow or an unvetted package.

**Make it a skill.** VGV turned the interview into a skill that writes a detailed spec file to help a single-shot implementation (skill content shown only as an image).

**When to use it.**
- Complex features with branching implementation paths (e.g., a caching layer: offline-first? invalidation strategy? mobile only or web too?).
- Ambiguous requirements: "Add analytics" forces answers on which events, privacy stance, real-time dashboards vs batch reporting.
- Two-session spec workflows: interview to a spec, then a fresh session executes with all ambiguity pre-resolved.
- Onboarding to a new codebase, combined with Plan Mode.

**When it gets annoying (when not to use it).**
- Simple, unambiguous tasks ("add a null check").
- Exploratory conversation: the multiple-choice format constrains half-formed ideas; free-form chat is better.
- Trivial implementation details (naming); if the agent escalates those, "something has gone wrong". The tool is for architectural and product-level decisions.

**The real value.** Decisions become visible (captured in conversation history as rationale); assumptions are confronted up front while cheap; the spec gets stress-tested because Claude is "relentless about edge cases" (e.g., request succeeds but returns malformed JSON; animation on first launch only or every time?).

**Recommended flow (with Plan Mode).** (1) Write a minimal `plan.md`, a few sentences. (2) Prompt: read `@plan.md` and interview me in detail with AskUserQuestion about technical implementation, UI/UX, concerns and tradeoffs; ask non-obvious questions; continue until covered, then update the spec. (3) Review answers, iterate, ask your own follow-ups. (4) New session with the spec as context executes.

**Domain-specific question areas (Flutter).** Target platforms, state-management consistency (Bloc vs Riverpod vs Provider), widget composition, testing strategy (unit, widget, integration), accessibility, performance constraints.

**Caveats.** Anecdotal ("In my experience"); the page ends with a call to action for VGV's AI services.

## Key quotes
1. "every major decision has been explicitly made by you." (What is the AskUserQuestion Tool?)
2. "These aren’t the kinds of questions Claude should guess the answer to." (When You Should Use it: ambiguous requirements)
3. "If you’re asking Claude to “add a null check to this function”, you don’t need an interview." (When it Gets Annoying to Use)
4. "Not every question deserves human escalation." (When it Gets Annoying to Use)
5. "Claude is relentless about edge cases." (The Real Value)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
- **(a) Classifying requests:** the use/don't-use lists are a ready-made classifier rubric: *ambiguous* (multiple valid interpretations), *branching* (several reasonable implementations), *unfamiliar context* → ask; *simple and unambiguous* or *syntactic* → don't ask. That is a type/ambiguity axis to sit beside size and risk.
- **(b) How much to ask:** escalate only "architectural and product-level decisions"; leave syntactic choices to linters and conventions. A good rule for our medium class: ask only questions whose answer changes the design or the acceptance criteria.
- **(c) Spec format and approval:** answers are captured as decisions with rationale; the spec file is updated after the interview and a fresh session executes it. Approval is implicit (the developer reviews before step 4); we would make it explicit for clients.
- **(d) Skills and markdown:** VGV already packages the interview as a skill writing a markdown spec, plus a per-stack list of question areas. We could ship a generic interview skill with **domain question banks** (mobile, web, data, integrations) as separate markdown files the skill loads by request type.
