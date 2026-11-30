# Sensenmann: Code Deletion at Scale

> **Source record**
> - **ID:** S-142
> - **Author / org:** Phil Norman (Google; Zürich Engineering Productivity team), Google Testing Blog
> - **Type:** article (company engineering blog post)
> - **Date:** 2023-04-28
> - **URL:** https://testing.googleblog.com/2023/04/sensenmann-code-deletion-at-scale.html (body read via the blog's public Blogger feed, because the page renders its body with JavaScript)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (diagrams read only through their surrounding text)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Google built Sensenmann, a system that automatically finds dead code in its monorepo and sends code-review requests (changelists) to delete it. It submits over 1,000 deletion changelists a week and had deleted nearly 5% of Google's C++ when the post was written; Google estimates it has paid for itself tens of times over in saved maintenance. The technical core is a liveness analysis over the build graph plus runtime execution logs. The post stresses that the social side (how the automated change is described, the supporting documentation, and handling negative feedback) matters as much as the engineering, because engineers resist automated deletion of their code. It is a long-running, pre-LLM precedent for an automated agent that sends humans a steady stream of small, machine-authored changes to approve.

## Detailed notes
**Why delete.** Code costs engineering time to maintain even when unused: automated testing keeps running dead tests, and people doing large migrations waste effort migrating code that never runs. Cleanup is hard to justify manually, so it rarely happens. The project started at the team's annual hackathon. Name: German for the personification of Death.

**What to delete.**
- Blaze (internal Bazel) gives a dependency graph of binaries, libraries, tests and source files. Libraries not linked into any binary are deletion candidates.
- For binaries, the only real usefulness test is whether they run: internal binaries write a log entry when executed, aggregated into a **liveness signal** per binary. A binary not run for a long time gets a deletion changelist.
- Liveness is propagated through the build tree: everything a live binary depends on is live; what's left can be deleted, with a dead binary and its exclusive libraries removed in the same change.

**What not to delete.** Exceptions exist (API example code, programs run where no log signal is available, and others), so a **blocklisting system** marks them and avoids "bothering people with spurious changelists".

**Tests complicate liveness.** Test runs can't count as liveness, or every tested library would live forever. Each test should share the fate of the library it tests: library and test are made interdependent, forming strongly connected components, and Tarjan's algorithm finds dead components. Matching tests to libraries is heuristic: naming conventions, a "test only" marker engineers can add, otherwise edit distance between names. Cases where one test covers two libraries would need coverage data and were not yet handled.

**The social side ("Focus on the User").** Not everyone welcomes automated changelists deleting their code; the post compares the resistance to the introduction of unit testing 20 years earlier. Three parts of the communication strategy:
1. **Change descriptions** are the most important: the first thing a reviewer sees. Concise but with enough background for any reviewer to judge; too short and people lack information, too long and nobody reads it. Well-labelled links to documentation and FAQs help.
2. **Supporting documentation**, concise and navigable, written for different needs: reassurance that deletions can be rolled back, guidance for handling a wrong deletion (e.g. fixing a build-system misuse). Improved through iterations of user feedback.
3. **Handling feedback**, which is more often negative than positive and needs diplomacy, but is the best way to improve the system.

**Outcome.** Technical and social problems are "not entirely solved", but as both improve "the rate of acceptance of the deletions increases". The author notes this investment won't make sense everywhere; it pays off for a very large monorepo.

## Key quotes
1. "It submits over 1000 deletion changelists per week, and has so far deleted nearly 5% of all C++ at Google." (Deletion at Scale)
2. "automatically identify dead code, and send code review requests ('changelists') to delete it" (Deletion at Scale)
3. "Of primary importance are the change descriptions, as they are the first thing a reviewer will see." (Focus on the User...)
4. "At Google's scale, it is estimated that automatic code deletion has paid for itself tens of times over, in saved maintenance costs." (Onwards and Upwards)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-020 (OpenAI harness engineering): background "garbage collection" agents keep an agent-written codebase clean | An older, non-LLM system at Google does continuous automated cleanup at large scale and reports strong ROI | ✅ consistent; adds a long-running precedent with numbers |
| F-003: human review capacity is the binding constraint | Sensenmann's adoption depended on making each automated change cheap to judge (description, docs, blocklist) | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** deletions are routed by *evidence* (build-graph reachability plus runtime liveness), not by the agent's own judgment. For a cleanup lane, require an objective deadness signal (no references, no executions in N days) before a deletion is even proposed, and keep a **blocklist** of paths that are never auto-proposed.
- **(b) Learning criteria:** the acceptance rate of automated changes is the feedback metric; rejections plus their stated reasons feed the blocklist and the change-description template. Our factory can track acceptance per change class and per team the same way.
- **(c) Keeping review sustainable:** (1) a standing **deletion/cleanup agent** counters agent-driven codebase growth (S-141); (2) the **change description is the review interface**: a fixed, short template with the evidence and a link to an FAQ ("how to roll back", "how to opt out") lets reviewers approve machine changes in seconds; (3) expect and budget for social resistance when rolling this out at clients.
