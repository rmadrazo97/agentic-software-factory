# Automating dead code cleanup (Meta SCARF, part 2 of the "automating product deprecation" series)

> **Source record**
> - **ID:** S-404
> - **Author / org:** Will Shackleton, Andy Pincombe, Katriel Cohn-Gordon (Meta Engineering blog)
> - **Type:** article (company engineering blog post)
> - **Date:** 2023-10-24
> - **URL:** https://engineering.fb.com/2023/10/24/data-infrastructure/automating-dead-code-cleanup/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (code examples read as text). The companion posts on product deprecation and data removal, and the FSE 2023 industry paper "Dead Code Removal at Meta", were not read.
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (copyrighted)

## Summary
Meta's Systematic Code and Asset Removal Framework (SCARF) includes a subsystem that finds dead code and automatically sends change requests to delete it, daily. It builds a cross-language dependency graph from compilers (via Glean), augments it with runtime usage (endpoint logs, script invocations, dynamic dispatch) and app-specific rules, and deletes unreachable subgraphs, including cycles. Over five years it deleted more than 100 million lines in over 370,000 change requests. Changes come through Meta's CodemodService, which also runs hundreds of other automated change types (formatting, removing completed experiments, API migrations, adding types). In some languages confidence is high enough that SCARF changes are accepted and merged with no human. The post is candid about limits: false positives reached production at times, so the system errs towards false negatives.

## Detailed notes

### Code analysis
- Per-language dependency graph extracted from compilers via **Glean**, then augmented with dynamic usage: API endpoint use from operational logs, internal script and command invocations, Django template hooks and URI routing in Instagram's backend, dynamically referenced async job dispatch.
- Cross-language: client code in Java, Objective-C and JavaScript, server code in Hack, infrastructure in Python form one graph through APIs and known dynamic references.
- Works at **symbol level**, not file level (e.g. a single unused variable).

### "Garbage collection"
- Finds unreachable nodes and subgraphs in the augmented graph and **generates deletion change requests daily**. Whole-graph analysis can delete cycles.
- Trade-off: the earlier design classified each symbol individually at runtime (fast to prototype, no upfront indexing). Moving to whole-graph analysis lengthened the pipeline but increased dead code removed from one of Meta's largest codebases by nearly 50%, and gave visibility of how much code is alive, dead, and being removed per pass.

### Fine-tuning the graph
- Some references do not block deletion. Language-semantics rule: if a class is never instantiated, an `isinstance` branch for it is dead and can be inlined away.
- Application-semantics rule: a URI route whose endpoint gets no production traffic can be removed from the dispatch table, which language analysis alone cannot know.

### Automating changes: CodemodService
- An internal service where engineers deploy configurations to automate code changes at scale. SCARF was the first company-wide, fully automated code change at Meta and was built together with CodemodService.
- CodemodService now powers hundreds of change types: formatting, removing completed experiments, large API migrations, improving type coverage in Python and Hack.

### Scale and review
- Change requests carry a **human-readable description explaining the analysis** that proved the code dead.
- More than 100 million lines deleted in over 370,000 change requests over five years; analyses hundreds of millions of lines.
- **False positives** caught in review are triaged and used to improve the analysis (usually a new kind of dynamic usage). Some wrong deletions have reached production; other mechanisms catch them and they are treated as serious incidents.
- **Auto-merge where confidence is high:** in some languages, changes are accepted and merged without human intervention.

### Limits
- Dead-code removal speeds up product deprecation but does not solve it; covering every kind of usage is hard.
- Safety fallback: a textual search (BigGrep) for references, beyond the curated graph, blocks deletion of, e.g., MySQL tables referenced by name or code called through strings or `eval`. This creates false negatives but avoids false positives, "a more serious problem" when deleting automatically.
- Engineers can act faster than the automation: if they know their change made a subgraph unreachable they delete it themselves rather than wait for indexing and a later SCARF pass.

## Key quotes
1. "SCARF combines static and dynamic analysis of programs to detect dead code from both a business and programming language perspective." (intro bullets)
2. "it has automatically deleted more than 100 million lines of code in over 370,000 change requests." (Dead code removal at scale)
3. "In some languages, we have such high confidence in our analysis that we can automatically accept and merge the change requests without human intervention" (Dead code removal at scale)
4. "This approach can cause false negatives, but avoids false positives." (Is dead code removal sufficient?)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006: auto-merge only for classes you'd merge anyway, decided by fixed checks | SCARF auto-merges only in languages where the analysis has earned high confidence; elsewhere humans review, and review-caught false positives improve the analysis | ✅ consistent (per-class trust earned over time) |
| F-006: Google's deletion agent removes dead code in 1,000+ changes a week [S-142] | Meta runs a comparable, independent system at similar scale (370,000+ changes in five years) | ✅ corroborates with a second company |
| Agent requests: evidence must be re-runnable by a fixed check, not accepted as stated | SCARF's deletions rest on a graph analysis plus a textual-reference safety net, described in each change | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** dead-code deletion is driven by **evidence that combines static references and runtime usage**, biased to false negatives (any textual reference blocks deletion), with the evidence written into each change description, and auto-merge only for classes whose false-positive rate has been shown to be low.
- **(b) Lightest adoption:** we do not build a SCARF. A dead-code skill runs the client's existing tool (S-407: knip, vulture, compiler warnings) as the re-runnable finder, adds a "grep for the symbol name anywhere in the repo" veto as the false-negative bias, and cites the client's own telemetry (e.g. zero traffic to a route for N days) only when the client already has it. Deletions start in full review; F-006 shadow mode promotes the class to approve-and-merge once humans accept them unchanged. Note that agent-requests invariant 2 forbids auto-merge for fixes of agent-raised items, so Meta-style auto-merge would need a deterministic-tool trigger outside the raise path (like dependency updates), merged by a human-approved policy change.
- **(c) Values:** serves *safe by structure* (fixed analysis decides; textual veto fails closed) and *protect human attention* (description carries the proof). Strains *thin by default* if attempted at Meta's depth (cross-language graph plus runtime logs); the lightweight version should stay single-language and tool-backed. Also a reminder for *autonomy inside bounds*: even Meta saw wrong deletions reach production, so auto-merge for deletions needs a client-merged policy change and rollback by revert.
