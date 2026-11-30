# How we replaced PRDs with AI prototypes (with our prompts)

> **Source record**
> - **ID:** S-186
> - **Author / org:** Omar Mousa (product and go-to-market leader; guest author) on LogRocket's Substack "Product: Behind the Craft"
> - **Type:** article (practitioner newsletter post)
> - **Date:** 2025-08-15
> - **URL:** https://stories.logrocket.com/p/thought-leadership-how-we-replaced-prds-ai-prototypes
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded images not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Mousa argues that PRDs go stale, invite interpretation, slow iteration and do not scale alignment, and that AI-generated clickable prototypes make them unnecessary in many cases: "the prototype becomes the spec". He proposes a lightweight **"AI Spec"**: a prompt-generated prototype, a two-to-three-sentence narrative of the user goal and pain, two or three annotated edge cases, and linked artifacts per audience. Classic PRD parts move into the prototype: user stories become simulated journeys, feature descriptions become annotated flows, **acceptance criteria become edge-case walkthroughs**. He keeps documents for compliance, legal and deeper edge cases, and recommends a crawl-walk-run adoption. It is the strongest "prototype as spec" position in our set; the opening scenario is illustrative ("Picture this"), and no results are measured.

## Detailed notes
**Why PRDs fail.** They go stale; engineers and designers still guess despite detailed language; they are too heavy for experiments and MVPs; more cross-functional teams mean more interpretation.

**The illustrative flow.** A PM generates an onboarding prototype from natural language in under 15 minutes, a designer layers in branding and accessibility, an engineer clarifies logic branches and scaffolds a build in v0, all within a day. Presented as a hypothetical scenario.

**What moves into the prototype.** User stories → simulated user journeys; feature descriptions → interactive mockups with annotated flows; acceptance criteria → edge-case walkthroughs baked into the experience.

**Tool map by purpose** (drawing on Colin Matthews' guide): chat assistants for one-page functional prototypes; image models for visual direction; interactive mockup tools (Stitch, Uizard, Figma AI) for flows and stakeholder review; code-generation environments (v0, Lovable, Copilot, Cursor, Replit) for multi-page, logic-driven prototypes and engineering handoff.

**The "AI Spec" (lightweight PRD).**
1. Prompt + AI prototype: a clickable flow describing the intended journey.
2. Contextual narrative: two to three sentences on user goal, current pain, value unlocked.
3. Edge-case scenarios: two to three likely edge cases, annotated in the prototype.
4. Linked artifacts: prototype, image boards, generated code, labelled for design, engineering and leadership.

**Crawl, walk, run.** Crawl: one low-risk initiative, prototype alongside the traditional spec. Walk: for a medium-complexity feature, replace the PRD's feature description with an annotated prototype used in sprint planning. Run: prototypes as the central alignment artifact; add documentation only when compliance, legal or deeper edge cases require it.

**Prompts.** Three short Bolt prompts (garage-management SaaS, marketing automation, fitness form coaching), each naming target user and core features; he says long structured prompts are unnecessary because tool defaults are good.

**Caveat he states.** PRDs keep a place: regulatory traceability and stakeholders who prefer to read.

## Key quotes
1. "the prototype becomes the spec, living, testable, and ready to iterate." (Intro scenario)
2. "Acceptance criteria → Edge-case walkthroughs baked into the experience" (How AI revolutionizes prototyping)
3. "This is what I call the "AI Spec": part narrative, part prototype, but fully aligned." (Reimagining the PRD)
4. "Layer in documentation only when needed (i.e., compliance, legal, or deeper edge cases)" (Crawl, walk, run)
5. "But if your process depends on documents alone, you’re building blind." (Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
- **(a) Classifying requests:** the crawl/walk/run ladder is itself a size and risk ladder: low-risk UI tweaks → prototype only; medium features → prototype replaces the feature description; compliance/legal → add documents. It agrees with Uber (S-185) that regulated work needs written specs.
- **(b) How much to ask:** for UI-heavy, medium requests, ask the client to react to a prototype instead of answering questions; the narrative is capped at two to three sentences and edge cases at two to three, which is a concrete "medium class" budget.
- **(c) Spec format and approval:** the AI Spec's four parts (prototype link, short narrative, a few edge cases, linked artifacts) are a good **medium-tier spec template**. But for an agent factory, acceptance criteria "baked into the experience" are not machine-checkable; we would extract each annotated edge case into a written acceptance criterion in the validation contract (F-007). Approval is a stakeholder click-through, which suits a client sign-off step.
- **(d) Skills and markdown:** an `ai-spec.md` template with those four headings, filled by a prototype skill; the prototype is linked, not embedded.
