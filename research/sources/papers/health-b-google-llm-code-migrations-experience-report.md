# How is Google using AI for internal code migrations?

> **Source record**
> - **ID:** S-402
> - **Author / org:** Stoyan Nikolov, Daniele Codecasa, Anna Sjövall, Maxim Tabachnyk, Satish Chandra (Google Core); Siddharth Taneja, Celal Ziftci (Google Ads)
> - **Type:** paper (industry experience report, arXiv)
> - **Date:** 2025-01-12 (arXiv v1)
> - **URL:** https://arxiv.org/abs/2501.06972 (read as HTML: https://arxiv.org/html/2501.06972)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (sections I to VIII; figures read only through their captions and surrounding text; related work skimmed)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (the paper is CC BY 4.0, so fuller reuse would be allowed with attribution; we keep notes and short quotes)

## Summary
An experience report on using a fine-tuned Gemini model inside Google's existing large-scale-change machinery to do migrations and cleanups that deterministic AST tools handled poorly: int32 to int64 IDs in Ads, JUnit3 to JUnit4, Joda-Time to `java.time`, and removal of stale experiment flags. The LLM only generates edits. Finding locations and validating results stay mostly deterministic (Code Search, Kythe, builds, tests), and the existing LSC system shards the output into small changes for code owners. Success is defined as at least 50% end-to-end time saved, including review and rollout. The repeated lesson is that review and landing, not generation, became the bottleneck: the teams deliberately throttled how many changes they generated per week.

## Detailed notes

### Framing (sections I to III)
- Generic AI tools (completion, review, Q&A) are mass-market; this paper is about bespoke LLM workflows for migrations of the kind the LSC infrastructure (S-401) could not do deterministically, because the context and the exact edit vary too much to encode as AST passes.
- Prompts are informal rule lists ("You are a software engineer tasked to do {TASK}. Here are the rules…").
- A reusable toolkit of sub-steps (discovery, edit generation, validation, repair, ranking) is combined per migration, so new cases onboard quickly.
- **Division of labour:** LLM for edit generation; deterministic AST/symbol tools for locating and validating; humans review as for any code and add missing tests; landing depends on the product.
- **Metric:** success means AI saves at least 50% of the end-to-end time (finding places, generating, reviewing, rolling out), not "percent of code written by AI". Quality is assured by normal human review; long-term quality impact "remains to be seen".

### int32 to int64 IDs in Google Ads (section IV)
- Tens of thousands of locations in thousands of files; estimated at hundreds of engineer-years if done manually.
- Workflow: an expert finds the seed field; Kythe finds references to it, then references to those, three levels deep (breadth-first); regex and parsing filters remove false positives; the toolkit generates verified changes (only code that passes unit tests); the same engineer checks and fixes; changes are sharded to owning reviewers.
- Toolkit inputs: files plus line locations, one or two prompts, optional few-shot examples to decide whether a file still needs migrating. It expands the set with related tests and interfaces using cross-references, groups related files into one model call, tries several prompt combinations in parallel (like pass@k over prompts), validates with build and tests, runs an ML "repair" step on failures (model trained on failures paired with fixing diffs), and ranks candidates against example diffs.
- Results: 80% of code in landed changes fully AI-authored (measured as per-character diff between the tool's first snapshot and the submitted version); humans usually had to revert some incorrect or unnecessary edits; total time cut by about 50% by engineers' estimate, including review and landing; much less cross-team communication because one engineer could produce all the changes.

### JUnit3 to JUnit4 (section V)
- Old tests are debt that "replicate themselves" when developers copy them.
- The existing LSC system split the output into smaller changelists for test owners.
- Results: 5,359 files, more than 149,000 lines changed in 3 months; 87% of AI-generated code committed unchanged. **"The bottleneck in the process was the speed at which engineers could review the changes."** They limited the number of changes generated per week to avoid overwhelming reviewers.

### Joda-Time to `java.time` (section VI)
- Changes cross class interfaces, so they must be split into chunks that can be reviewed and committed separately, and only in directories **where reviewers have bandwidth**. Conversion functions are inserted at boundaries with components not migrated yet.
- Kythe-based clustering of the cross-reference graph decides which files migrate together, the fan-in/out, and whether calls escape the chosen scope (then add transition wrappers). Whole clusters go into one prompt for consistency.
- Ongoing at writing; estimated 89% time saved on small clusters (tech leads comparing with manual work). Large clusters and Guice-mediated dependencies remain hard.

### Cleanup of stale experiment flags (section VII)
- The experimentation system already lists stale flags (value unchanged for a long time); cleanup was manual. An existing AST tool for C++ missed cases; the goal was a language-agnostic approach.
- Steps: find references (Code Search), delete flag references, simplify conditionals, remove now-dead code, update or delete tests.
- Test flags often have different names than the production getter, so a first LLM pass **tags** the matching test flag with a comment; a second pass deletes code across implementation and tests in one call (large context window), given the flag's final value. Validations check that all instances are gone, the build passes and tests pass.
- Implementation cleanup is high quality, including removing functions that became dead. Hardest part: tests that exercise several flags at once; they rely on failing tests plus model repair, or leave it to reviewers.

### Takeaways (section VIII)
- **LLM + AST together:** split migrations into discrete steps; LLM planning is often unnecessary complexity. AST checks are "always correct", immune to model or prompt drift, and can catch model mistakes (e.g. unnecessary comments, changed methods) by diffing before/after ASTs. Non-LLM steps are cheaper.
- **Divide and conquer:** small, well-defined LLM steps are more reliable; a shared build-fixing step improves every migration.
- **Landing is a human process:** reviews and rollouts need humans and become bottlenecks; they had to slow some migrations down to avoid overwhelming review teams and to roll out gradually.
- **Measure business outcomes**, not hermetic evals.
- Hidden costs: training engineers in bespoke AI workflows, maintaining tooling used by few people, and the ongoing trade-off between fine-tuned and off-the-shelf models.

## Key quotes
1. "The LLM role is focused on the edit generation." (Section III)
2. "we have defined success as AI saving at least 50% of the time for the end-to-end work." (Section III)
3. "The bottleneck in the process was the speed at which engineers could review the changes." (Section V)
4. "We discovered that LLM planning capabilities are often not needed and add a layer of complexity that should be avoided when possible." (Section VIII-B)
5. "We needed to slow down some of the migration work to avoid overwhelming the teams that had to do the reviews" (Section VIII-D)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: review capacity, not agent capacity, is the binding constraint | Review speed was the stated bottleneck in the JUnit migration; generation was throttled weekly; landing is "a human process" | ✅ confirmed with numbers |
| I-010: autonomous queues sized to review budget | They generated only as many changes per week as reviewers could absorb, and migrated only directories with reviewer bandwidth | ✅ consistent |
| F-006 implication 4: cleanup agents are part of maintenance | Stale-flag cleanup is done by an LLM workflow fed by a deterministic staleness list | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** **deterministic finder, LLM editor, deterministic checker.** A fixed signal says what is stale or deprecated; the model only writes the edit; build, tests and an AST/diff check decide whether it is kept; output is chunked by owner and throttled to reviewer bandwidth. Success is measured end to end (time to landed change), not as AI-authored share.
- **(b) Lightest adoption:** a cleanup skill for the `sre` agent whose brief must cite a re-runnable finder command (agent-requests already requires evidence a fixed check can re-run), plus the existing `verify` step and merge tiers. Throttling needs nothing new: each chunk is a PR under `maxOpenPRs`. Measure per change class the share of changes landed unchanged (87% here) as the shadow-mode agreement signal F-006 asks for.
- **(c) Values:** serves *protect human attention* (throttle to review capacity) and *safe by structure* (fixed checks decide, the model only edits). Supports *thin by default*: the paper explicitly warns that LLM planning layers and bespoke tooling carry a maintenance cost, which argues for one generic cleanup skill rather than a migration platform.
