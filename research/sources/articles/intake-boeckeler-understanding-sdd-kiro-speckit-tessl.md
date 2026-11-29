# Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl

> **Source record**
> - **ID:** S-167
> - **Author / org:** Birgitta Böckeler (Thoughtworks), on martinfowler.com, series "Exploring Gen AI"
> - **Type:** article (folder: `articles/`)
> - **Date:** 2025-10-15
> - **URL:** https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text read (screenshots and the file-topology figure not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
A practitioner's hands-on evaluation of three spec-driven development (SDD) tools, written in September–October 2025. Böckeler separates three levels of SDD (**spec-first**, **spec-anchored**, **spec-as-source**) and defines a spec as a structured, behaviour-oriented natural-language artefact, distinct from the always-loaded "memory bank" (rules, constitution, steering). Her central finding for Q1 is a **size mismatch**: each tool imposes one heavyweight workflow regardless of the request, so a small bug became 4 user stories with 16 acceptance criteria in Kiro, and a 3–5 point story in spec-kit produced more markdown to review than the feature was worth. She concludes that an effective tool must offer "a few different core workflows, for different sizes and types of changes", a good spec-review experience, and iterative small steps.

## Detailed notes

### Definitions
- SDD = writing a spec before writing code with AI; the spec becomes the source of truth for human and AI.
- Three levels: **spec-first** (spec written for the task at hand), **spec-anchored** (spec kept and evolved with the feature), **spec-as-source** (only the spec is edited; code is generated). All tools she found are spec-first; few are anchored.
- Spec vs memory bank: specs apply only to tasks that create or change a specific functionality; memory-bank files (rules, product/tech descriptions) apply to every session.

### The tools (as she used them in September 2025)
- **Kiro:** Requirements → Design → Tasks, one markdown file each. Requirements are user stories ("As a…") with GIVEN/WHEN/THEN acceptance criteria; tasks trace back to requirement numbers. Memory bank is "steering" (`product.md`, `structure.md`, `tech.md`). Mostly spec-first.
- **spec-kit (GitHub):** CLI plus slash commands; Constitution → (Specify → Plan → Tasks) repeated. Heavy use of checklists inside the files to track user clarifications, constitution violations and research tasks, like a "definition of done" per step, but interpreted by the AI. One spec is many files; a branch per spec suggests spec-first per change request.
- **Tessl Framework (private beta):** the only one aiming at spec-anchored and spec-as-source; 1:1 spec-to-code-file mapping, generated code marked do-not-edit; regenerating showed non-determinism, pushing her to make the spec ever more specific.

### Observations relevant to sizing
- **One workflow for all sizes:** neither Kiro nor spec-kit seemed suitable for most real-life problems because they don't cater to different problem sizes. Kiro on a small bug was "a sledgehammer to crack a nut" (4 user stories, 16 ACs). spec-kit on a 3–5 point brownfield story created so many steps and files that plain AI-assisted coding would have been faster and felt more in control.
- **Review burden:** spec-kit's markdown was repetitive with itself and with existing code; she would "rather review code than all these markdown files". Kiro's three files were easier to grasp.
- **False sense of control:** agents still ignored instructions (regenerated existing classes from research notes) or over-applied them (a constitution article).
- **Iterative vs up-front:** small iterative steps have historically kept us in control; she is sceptical of lots of up-front, verbose spec design.
- **Functional vs technical separation** was hard to keep in practice.
- **Target user and problem size unclear:** probably not large, unclear features, which need product specialists, research and stakeholder involvement.
- **MDD parallel:** spec-as-source risks combining MDD's inflexibility with LLM non-determinism.
- Conclusion: spec-first is valuable "in many situations" (she often writes a spec first herself), but the term is diffuse; some people use "spec" to mean "detailed prompt". She warns of "Verschlimmbesserung" (making it worse by trying to improve it).

## Key quotes
1. "it quickly became clear that the workflow was like using a sledgehammer to crack a nut." (Observations: One workflow to fit all sizes?)
2. "An effective SDD tool would at the very least have to provide flexibility for a few different core workflows, for different sizes and types of changes." (same section)
3. "To be honest, I'd rather review code than all these markdown files." (Reviewing markdown over reviewing code?)
4. "An effective SDD tool would have to cater to an iterative approach, but small work packages almost seem counter to the idea of SDD." (False sense of control?)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1): the factory should ask "nothing for trivial changes … a formal spec for large ones" | Supports the premise: a single heavyweight spec workflow over-specifies small changes (16 ACs for a small bug) and overloads review | ✅ consistent |
| S-152 (Kiro property testing) describes Kiro specs | Same Requirements → Design → Tasks structure with GIVEN/WHEN/THEN ACs, as of Sept 2025 | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** evidence that classification must come *before* any spec template is applied; a fixed pipeline is the failure mode. Type matters as well as size (she names "different sizes and types of changes").
- **(b) How much to ask:** for small and medium work, the cost of reviewing generated markdown can exceed the cost of the change. Default to no spec for small fixes, and cap spec length for medium ones.
- **(c) Spec format and approval:** prefer one short spec file with requirements and ACs (Kiro-like) over many repetitive files; keep the spec (task-scoped) separate from the always-loaded memory bank; decide explicitly whether specs are spec-first or spec-anchored. A spec review is only worth it if it is quicker than a code review.
- **(d) Skills and markdown:** spec-kit's per-step checklists show that "definition of done" per phase can live in markdown templates, with the caveat that the AI interprets them, so hard gates still need deterministic checks.
