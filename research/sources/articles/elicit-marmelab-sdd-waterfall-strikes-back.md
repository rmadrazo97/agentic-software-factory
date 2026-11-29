# Spec-Driven Development: The Waterfall Strikes Back

> **Source record**
> - **ID:** S-189
> - **Author / org:** François Zaninotto, founder and CEO of Marmelab (a Paris web development studio; lead developer of react-admin)
> - **Type:** article (studio blog)
> - **Date:** 2025-11-12
> - **URL:** https://marmelab.com/blog/2025/11/12/spec-driven-development-waterfall-strikes-back.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded images and video not inspected; linked session logs not read)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
A studio founder's critique of spec-driven development toolkits (spec-kit, Kiro, Tessl, BMad Method): they revive Big Design Up Front. Examples: spec-kit produced **8 files and 1,300 lines** to display the current date in an app; Kiro produced requirements, design and tasks documents for adding one "referred by" field to contacts. He lists seven shortcomings (context blindness, "Markdown madness", systematic bureaucracy, faux agile user stories, double code review, false sense of security, diminishing returns on large codebases) and argues SDD repeats the no-code mistake, because catching its errors needs someone who is both business analyst and developer. His alternative, "Natural Language Development": split complex requirements into simple ones and iterate on the riskiest assumption first, Lean-Startup style; he built a 3D sculpting tool with Claude Code in about 10 hours without a spec. He concedes SDD helps agents stay on task and sometimes finds edge cases.

## Detailed notes
**Context.** SDD: an LLM writes product specs, an implementation plan and a task list before coding. Tools named: spec-kit (GitHub), Kiro (AWS), Tessl, BMad Method; he recommends Böckeler's comparison (S-188).

**Examples.** spec-kit: show the current date in a time-tracking app → 8 files, 1,300 lines. Kiro: add "referred by" to contacts in Atomic CRM → Requirements.md, Design.md, Tasks.md.

**Shortcomings.**
1. *Context blindness:* SDD agents find context via text search and miss existing functions; functional and technical expert review is still needed.
2. *Markdown madness:* too much text, especially in design; developers hunt for mistakes in verbose, expert-sounding prose.
3. *Systematic bureaucracy:* a three-step design process is excessive for most cases; repetition, imaginary corner cases, "overkill refinements".
4. *Faux agile:* generated "user stories" are often not user stories (e.g., a storage requirement phrased as one).
5. *Double code review:* the technical spec contains code to review, and the implementation must be reviewed again.
6. *False sense of security:* the agent marked "verify implementation" done without writing a unit test, writing manual test steps instead.
7. *Diminishing returns:* works from scratch, but specs miss the point as the app grows; "mostly unusable" for large existing codebases.
Most agents already have a plan mode and a task list, so SDD often adds little and can raise cost.

**Revenge of the project manager.** SDD tries to solve "how do we remove developers?" by guarding agents with meticulous planning, like Waterfall. Big Design Up Front piles up hypotheses; software development is non-deterministic (cites No Silver Bullet). It needs someone who masters both analysis and development, so it repeats the no-code promise.

**A new hope.** Agile traded predictability for adaptability. Give an agent a simple enough problem and it stays on track; split complex requirements into simple ones. Loop: identify the next riskiest assumption → design the simplest experiment → build it → iterate. His session instructions were often short and vague; small increments converge fast when implementation is cheap. Coding agents "supercharge Agile": write the backlog and watch it built, "no mockups needed". He names it "Natural Language Development" and wishes agents had richer visual pointing tools.

## Key quotes
1. "SDD produces too much text, especially in the design phase." (Markdown Madness)
2. "the trade-off (spending 80% of your time reading instead of thinking) is, in my opinion, not worth it." (after the shortcomings list)
3. "SDD is a step in the wrong direction" (Revenge of the Project Manager)
4. "Software development is fundamentally a non-deterministic process" (Revenge of the Project Manager)
5. "Coding agents supercharge Agile" (A New Hope)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
This is the strongest "when specs hurt" evidence in the Q1 set, from a studio that builds for clients.
- **(a) Classifying requests:** his examples (display a date; add one field) are exactly the "trivial/small" class where a spec chain is waste. A classifier must route these to *no spec*. He also notes SDD degrades on large existing codebases, so "brownfield" is a type signal that favours small increments over a big up-front spec.
- **(b) How much to ask:** the alternative to asking more is **splitting**: when a request is big, first try to break it into simple, independently testable increments ordered by risk; only what cannot be split needs a large spec.
- **(c) Spec format and approval:** avoid code in specs (it doubles review), avoid generated pseudo-user-stories, and never let the agent self-certify "verified" (his example of manual test steps instead of tests). That supports a short intent + acceptance-criteria spec whose checks are executed by the factory (F-007), not a design document.
- **(d) Skills and markdown:** keep the spec skill's output budget small (lines/files), lean on the harness's plan mode and task list for medium work, and add a "split by riskiest assumption" step to the large-request skill.
