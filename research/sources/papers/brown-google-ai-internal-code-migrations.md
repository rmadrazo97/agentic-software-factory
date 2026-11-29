# How is Google using AI for internal code migrations?

> **Source record**
> - **ID:** S-228
> - **Author / org:** Stoyan Nikolov, Daniele Codecasa, Anna Sjövall, Maxim Tabachnyk, Satish Chandra (Google Core), Siddharth Taneja, Celal Ziftci (Google Ads)
> - **Type:** paper (experience report; arXiv cs.SE) (folder: `papers/`)
> - **Date:** 2025-01-12 (arXiv v1)
> - **URL:** https://arxiv.org/abs/2501.06972 (PDF https://arxiv.org/pdf/2501.06972)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full PDF read (text extraction; figures not inspected)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (arXiv lists the license as CC BY 4.0; full text would be permitted, notes kept for brevity)

## Summary
An experience report from Google on LLM-assisted migrations in mature (20+ year) codebases, including Google Ads (500M+ lines). It argues that generic IDE AI tools are not enough for repo-level change; "bespoke" workflows combine **deterministic discovery** (Code Search, Kythe cross-references, AST filters), **LLM edit generation** (a Gemini model fine-tuned on Google code), **automated validation** (build, tests) with ML-powered repair, and **human review and rollout** that remain the bottleneck. A shared migration toolkit with reusable sub-steps lets new migrations onboard quickly. Success is defined as at least 50% saving of end-to-end time (discovery, generation, review, rollout), not percentage of AI-written code. Case studies: int32→int64 IDs in Ads (80% of code in landed changes fully AI-authored; ~50% time saved), JUnit3→JUnit4 (5,359 files, 149K+ lines in 3 months; ~87% of AI code committed unchanged; review speed was the bottleneck), Joda-Time→java.time (~89% time saved on small clusters, estimated), and experimental-flag cleanup.

## Detailed notes

### Setting (sections I–III)
- Google uses AI at two levels: generic tools for everyone (code completion with 38% acceptance assisting 67% of code characters; code-review comment resolution >8%; smart paste ~2% of IDE code; build-fix prediction) and bespoke solutions per product area, such as migrations.
- Pre-LLM, Google already ran large-scale changes with static analysis and tools like Kythe, Code Search and ClangMR. Deterministic AST passes struggle when contextual clues and edits vary a lot; LLMs lower the barrier there.
- LLMs handle edit generation; locating changes and validating them is "mostly" deterministic AST/symbol work, with some LLM help. Humans review LLM changes like any other code and add missing tests.

### int32→int64 IDs in Ads (section IV)
- Workflow: an expert finds the seed (protocol buffer field), uses Code Search + Kythe + scripts to find a superset of locations (references-to-references, three levels, breadth-first), filters false positives (regexes for casts; test values; parsing to drop irrelevant definitions); the toolkit then runs autonomously and produces changes that pass unit tests; the expert reviews, fixes, and shards changes to owning reviewers.
- Toolkit: expands seed files with related tests, interfaces and dependencies via cross-references; groups related files into one model query; few-shot "does this file need migrating?" check; multiple candidate edits per group (varying prompts, like pass@k), validated by build and tests; failed validations trigger an ML "repair" step trained on build/test failures and their fixes; candidates are scored (e.g. closeness to example diffs) and the best is kept.
- Outcome: 80% of code modifications in landed changes fully AI-authored; engineers estimate ~50% total time saved including review and landing; humans often had to revert unnecessary or wrong edits, which led to investment in LLM-driven verification.

### Other migrations (sections V–VII)
- JUnit3→JUnit4: a simple rule-list prompt (the rules humans use), build and test, failures sent back for repair. 5,359 files, 149K+ lines in 3 months; generation was deliberately throttled per week so reviewers were not overwhelmed.
- Joda-Time→java.time: Kythe-based targeting per directory with reviewers ready; a cross-reference DAG clusters files to migrate together, checks fan-in/out, and whether calls escape the component (then transition wrappers are needed); ~89% time saved on small clusters by tech-lead estimates.
- Experimental flag cleanup: inputs are files, flag symbol and value, test files, and cleanup instructions; the model deletes dead branches across implementation and tests.

### Takeaways (section VIII)
- LLM + AST together: split migrations into discrete steps (LLM generation, LLM introspection, AST techniques, grep); LLM planning is often unnecessary complexity; AST checks catch model mistakes (e.g. unwanted edits) by diffing before/after ASTs; non-LLM steps are cheaper.
- Divide and conquer: different engineers own and tune shared steps (e.g. build fixing) used by many migrations, giving economies of scale.
- Landing is a human process: reviews and rollouts are bottlenecks; generation was slowed down to protect reviewers.
- Measure business outcomes, not model evals; training engineers in bespoke techniques and maintaining bespoke tools are hidden costs; fine-tuned models trade cost against gains.
- Related work: the report's techniques are "agent-less" (localise → edit → repair from validation), noting that simpler non-planning setups can match or beat planning approaches on SWE-bench and cost less.

## Key quotes
- "The use of LLMs alone through simple prompting is not sufficient for anything but the simplest of migrations." (section I)
- "We discovered that LLM planning capabilities are often not needed and add a layer of complexity that should be avoided when possible." (section VIII-B)
- "Code reviews and change rollouts still require a human operator and can quickly become bottlenecks" (section VIII-D)
- "We purposefully limited the number of changes we generate every [week] to avoid overwhelming reviewers." (section V; the PDF text reads "weak")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: "The binding constraint is not agent capacity but human review capacity" | JUnit migration bottleneck was review speed; generation was throttled weekly; reviews and rollouts named as bottlenecks | ✅ confirmed (independent evidence) |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** before agents edit a large old codebase, invest in **targeting**: deterministic cross-reference search from a seed, clustering of files that must change together, and checks for whether a change escapes a component boundary. An onboarding assessment should check that such indexes (LSP, SCIP, Kythe-like) can be built for the client's stacks.
- **(b) Declaring stacks and apps as code:** per migration, the declared inputs are small: seed locations, one or two prompts (rules), validation steps, reviewers per directory. Our app declaration should carry the verify steps and owner routing (CODEOWNERS), not more.
- **(c) Sharing context across apps:** the shared toolkit with reusable, separately owned sub-steps (discovery, file grouping, build repair, candidate scoring) is the cross-app asset; per-app customisation is only prompts and validations. This matches our "thin layer + skills" stance.
- **(d) Stack-agnostic:** the same toolkit covered C++ and Java migrations; stack specifics were in validators and indexes.
- **Fit with `.factory/`:** supports a migration lane that sizes output to reviewer capacity (`maxOpenPRs`), shards changes to owning reviewers, and keeps deterministic steps as scripts in skills; argues against LLM planning layers where a fixed pipeline suffices.
