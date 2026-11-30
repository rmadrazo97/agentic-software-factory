# Accelerating Large-Scale Test Migration with LLMs (Airbnb: 3.5K Enzyme test files to React Testing Library in 6 weeks)

> **Source record**
> - **ID:** S-227
> - **Author / org:** Charles Covey-Brandt, Airbnb Engineering
> - **Type:** article (folder: `articles/`)
> - **Date:** unknown on the fetched page (image paths point to April 2025; secondary coverage on InfoQ is dated March 2025)
> - **URL:** https://airbnb.tech/?p=366 (Airbnb tech blog; also published on Airbnb's Medium engineering blog)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full article text read (HTML extracted)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account of an LLM-driven migration of an old part of a large codebase: nearly 3.5K React component test files moved from Enzyme (in use since 2015) to React Testing Library, estimated at 1.5 years of manual work, done in 6 weeks. The pipeline treated each file as a **state machine** of validation and refactor steps (Enzyme refactor → fix Jest → fix lint and tsc → done), with **retry loops** that fed validation errors and the latest file back to the model, and **rich context** (40K–100K tokens, up to 50 related files: component source, sibling tests, imports, examples). 75% of files migrated in the first four-hour bulk run; a "**sample, tune, sweep**" loop over the long tail reached 97% in four days; the last ~3% were finished by hand in about a week starting from the model's failing output. The main success driver was choosing the right related files, not prompt wording.

## Detailed notes

### Context and constraints
- Airbnb adopted RTL for new tests in 2020; Enzyme's access to component internals no longer matched modern React testing. The frameworks differ too much for a mechanical swap; deleting Enzyme tests would leave coverage gaps; the migration had to keep test intent and coverage.
- A mid-2023 hackathon showed LLMs could convert hundreds of files in days; the scalable pipeline was built in 2024.

### Pipeline
1. **Per-file steps as a state machine:** advance only when the previous step's validation passes; track progress, improve failure rates per step, rerun files or steps, run hundreds of files concurrently.
2. **Retry loops with dynamic prompts:** brute force beat prompt engineering: each retry includes the validation errors and the most recent file version, up to a configurable limit; most simple-to-medium files passed within 10 attempts.
3. **More context:** prompts grew to 40K–100K tokens with up to 50 related files, manually written few-shot examples, and well-written passing tests from the same project. Each prompt held the component source, the test file, the step's validation failures, related tests from the same directory (to keep team-specific patterns) and general migration guidelines.
4. **Breadth-first long tail:** each file stamped with an auto-generated `MIGRATION STATUS` comment (per-step results, Jest pass counts); a CLI reran single files or path patterns filtered by the stuck step. Loop: run all failing files → pick 5–10 samples of a common issue → update prompts/scripts → validate on the sample → sweep all remaining files.

### Results
- 75% in 4 hours; 97% after 4 days of tuning (just under 100 files left, some retried 50–100 times, a sign of the automation ceiling); remaining 3% fixed manually in about a week using the model's baseline output. Test intent and overall coverage maintained. Total cost (LLM API + six weeks of engineering) far below the manual estimate.

## Key quotes
- "we successfully migrated 75% of our target files in just four hours" (section 3)
- "the main success driver we saw was choosing the right related files … rather than getting the prompt engineering perfect" (section 3)
- "we found the most effective route to improve outcomes was simply brute force" (section 2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior Airbnb records | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** before an old codebase can absorb agent changes, its validation chain (tests, lint, type check) must run per file; Airbnb's pipeline only works because each step has a machine check. A factory's onboarding assessment should find these checks and their per-file invocation.
- **(b) Declaring stacks and apps as code:** the step list (refactor → test → lint → typecheck) is a stack-specific "verify chain" that belongs in a per-app declaration or skill, while the state machine, retry runner and status stamps are generic.
- **(c) Sharing context across apps:** context selection (sibling tests, nearest imports, good examples from the same project) is the lever; a shared "related files" resolver (repo map, S-223; semantic index, S-225) is worth more than prompt work.
- **(d) Stack-agnostic:** the pattern is stack-agnostic: per-unit state machine + validation-error retries + breadth-first "sample, tune, sweep" + human finish for the last few percent.
- **Fit with `.factory/`:** a "migration" lane whose skill runs units through declared verify steps with a retry ceiling (a Policy ceiling such as `maxTurns`), records per-unit status, and stops at a target completion rate, handing the remainder to the human-hours lane (F-003). The review budget (`maxOpenPRs`) bounds how fast results land.
