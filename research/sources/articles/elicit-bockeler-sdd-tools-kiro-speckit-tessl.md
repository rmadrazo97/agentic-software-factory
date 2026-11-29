# Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl

> **Source record**
> - **ID:** S-188
> - **Author / org:** Birgitta Böckeler (Distinguished Engineer, Thoughtworks), on martinfowler.com, "Exploring Gen AI" series
> - **Type:** article (practitioner evaluation)
> - **Date:** 2025-10-15
> - **URL:** https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (screenshots not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Böckeler defines three levels of spec-driven development (SDD): **spec-first** (write a spec, use it for the task), **spec-anchored** (keep the spec and evolve the feature through it) and **spec-as-source** (humans edit only the spec, never the code). She tries Kiro, GitHub's spec-kit and Tessl on real-ish problems and finds that each imposes **one workflow for all problem sizes**: Kiro turned a small bug into 4 user stories with 16 acceptance criteria, and spec-kit felt like overkill for a 3–5 point feature that plain AI-assisted coding would have done faster "and I would have felt much more in control". She would rather review code than verbose markdown, notes that agents still ignore or over-apply specs, and warns that spec-as-source may inherit the downsides of model-driven development plus LLM non-determinism. She still values spec-first in her own work and says "how do I write a good spec for AI?" is among the top practitioner questions.

## Detailed notes
**Definitions.** A spec is a structured, behaviour-oriented artifact in natural language that expresses functionality and guides an agent; distinct from the **memory bank** (rules files, architecture and product context relevant across all sessions). Spec-first / spec-anchored / spec-as-source as above. All tools she found are spec-first; few state a maintenance strategy for specs over time.

**Kiro.** Lightest of the three. Requirements → Design → Tasks, one markdown file each. Requirements are user stories ("As a…") with acceptance criteria in "GIVEN… WHEN… THEN…" form. Design has component architecture, data flow, data models, error handling, testing strategy. Tasks trace back to requirement numbers and can be run and reviewed one by one. Memory bank is "steering" (`product.md`, `structure.md`, `tech.md`). Appears spec-first, per task or story.

**spec-kit.** CLI plus slash commands: Constitution (immutable principles, a strong rules file) → Specify → Plan → Tasks. Each step instantiates files and prompts from templates via a bash script; one spec is made up of many files (shown as a diagram, not inspected), with checklists inside the files tracking user clarifications, constitution violations and research tasks, acting like a "definition of done" per step (interpreted by AI, so not guaranteed). One branch per spec, which suggests per-change specs, so she classifies it as spec-first rather than spec-anchored. GitHub's framing: your role is to steer and verify at each phase.

**Tessl Framework (private beta).** CLI and MCP server; the only tool aiming at spec-anchored and exploring spec-as-source. One spec per code file; generated code marked "GENERATED FROM SPEC - DO NOT EDIT"; spec tags such as `@generate` and `@test`. Reverse-engineering a spec from existing code and regenerating showed non-deterministic output.

**Observations and questions.**
- *One workflow to fit all sizes?* Neither Kiro nor spec-kit suits most real problems; small bug → 4 stories / 16 ACs ("a sledgehammer to crack a nut"); spec-kit on a 3–5 point brownfield feature took longer than plain coding. An effective tool needs "a few different core workflows, for different sizes and types of changes".
- *Reviewing markdown over code?* spec-kit's files were repetitive (with each other and with existing code) and tedious; Kiro's three files are easier but still too verbose for a small bug.
- *False sense of control.* Larger context windows do not mean the agent picks up everything: spec-kit's agent ignored research notes describing existing classes and regenerated them as new; at other times it over-applied instructions.
- *Functional vs technical spec.* She often could not tell when to stay functional and when to add technical detail; the profession has a poor track record of separating requirements from implementation.
- *Target user?* Demos include product goals and user stories, but it is left implicit whether developers, product people or both do the analysis.
- *Learning from MDD.* Spec-as-source resembles model-driven development; LLMs remove the parseable DSL and generators but add non-determinism, and lose the tool support that kept specs valid and consistent.

**Conclusion.** Spec-first is valuable; "SDD" is poorly defined and already "semantically diffused" (some use "spec" to mean "detailed prompt"). She asks whether these tools feed existing workflows to AI too literally and amplify review overload and hallucinations.

## Key quotes
1. "The requirements document turned this small bug into 4 “user stories” with a total of 16 acceptance criteria" (One workflow to fit all sizes?)
2. "I could have implemented the feature with “plain” AI-assisted coding, and I would have felt much more in control." (One workflow to fit all sizes?)
3. "An effective SDD tool would at the very least have to provide flexibility for a few different core workflows, for different sizes and types of changes." (One workflow to fit all sizes?)
4. "To be honest, I’d rather review code than all these markdown files." (Reviewing markdown over reviewing code?)
5. "Are we making something worse in the attempt of making it better?" (Conclusions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-152 (Kiro property testing) describes Kiro's requirements → design → tasks specs | Confirms the three-file Kiro workflow (as of Oct 2025) | ✅ confirmed |
| S-152 says Kiro's requirements use EARS-style acceptance criteria | Böckeler saw user stories with acceptance criteria in "GIVEN… WHEN… THEN…" format | ⚠️ differs (format may have changed between her test and S-152's source, or vary by spec; not resolved here) |

## Relevance to our framework
- **(a) Classifying requests:** the core critique *is* our Q1 requirement: SDD tools fail because they do not classify. Her test cases give calibration points: a small bug must not trigger a spec; a 3–5 point brownfield feature was already too small for spec-kit's full chain.
- **(b) How much to ask:** match the artifact count to size: zero files for trivial, one short file for medium, the full chain only for large. Generated acceptance criteria should scale too (16 ACs for a small bug is a failure signal we can lint for).
- **(c) Spec format and approval:** Kiro's three files with GIVEN/WHEN/THEN acceptance criteria and tasks traced to requirement numbers is a good *large-tier* format. Her review-fatigue point argues for approving a short spec (intent + acceptance criteria) rather than long design docs, and for deciding up front whether specs are spec-first (discarded) or spec-anchored (maintained). We should keep functional intent (what the client approves) separate from the technical plan (what reviewers check).
- **(d) Skills and markdown:** spec-kit's Constitution → Specify → Plan → Tasks commands and Kiro's steering files show the process can live entirely in slash commands and markdown; her lesson is to ship **several size-specific skill paths** instead of one.
