# Software Engineering at Google, Chapter 22: "Large-Scale Changes" (Rosie, the TAP train, global approvers)

> **Source record**
> - **ID:** S-401
> - **Author / org:** Hyrum Wright (chapter author; edited by Lisa Carey), in *Software Engineering at Google*, curated by Titus Winters, Tom Manshreck and Hyrum Wright (O'Reilly). Includes a boxed case study by Adam Bender.
> - **Type:** paper (book chapter)  (folder: `papers/`)
> - **Date:** 2020-03 (book publication, per the abseil.io book page)
> - **URL:** https://abseil.io/resources/swe-book/html/ch22.html (free HTML edition; landing page https://abseil.io/resources/swe-book)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (whole chapter, including footnotes)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (CC BY-NC-ND 4.0: no derivatives, so paraphrased notes and short quotes only)

## Summary
The canonical description of how Google runs codebase-wide cleanups and migrations ("large-scale changes", LSCs). An LSC is a logically related set of changes that cannot practically land as one atomic commit, so Google generates the whole change with tools and then lets **Rosie** split it into many small shards. Each shard is tested, mailed to a reviewer and submitted on its own. The chapter treats LSCs as a standing capability run by central infrastructure teams, not a one-off project. It names the conditions that make continuous cleanup possible: good tests, a uniform toolchain, automatic formatting, a lightweight approval committee, a single "global approver" for mechanical changes, and a static check that stops people reintroducing the removed pattern. It is the main pre-LLM reference for keeping automated cleanup PRs small and reviewable at scale.

## Detailed notes

### What an LSC is and who does it
- Categories: cleaning up common antipatterns found by codebase-wide analysis, replacing deprecated library features, enabling low-level infrastructure improvements such as compiler upgrades, and moving users from an old system to a new one. Most LSCs have near-zero functional impact.
- The largest have touched millions of references. The same tools scale down to a team changing a few dozen files.
- **Central teams own migrations.** The team that owns the infrastructure has the domain knowledge and a playbook for the few error categories. Asking every team to migrate is an "unfunded mandate"; organic migrations rarely finish because engineers copy existing code. Centralising internalises the cost and gets economies of scale.
- **"Filling potholes."** Once LSC tooling exists, it also pays for small fixes that would never be worth doing otherwise (example: renaming a header to fix an inconsistent separator, done with a couple of weeks of background effort, measurably reducing build failures).

### Why changes must be small
- VCS operations scale with change size; large atomic commits may be impossible.
- Merge-conflict probability rises with files touched and with the number of engineers.
- **"No Haunted Graveyards":** code nobody dares touch blocks migrations. The counter is thorough tests.
- **Heterogeneity kills automation:** different VCSs, CI systems, project-specific presubmits and formatting rules make sweeping changes hard. Google standardised some checks and asks teams to skip special checks for LSC shards.
- **Testing:** a failure in a 25-file change is easy to diagnose; in a 10,000-file change it is a needle in a haystack. Google accepts re-running the same tests many times (compute) to save engineer time.

### Testing at scale: the TAP train (Adam Bender case study)
- 10% to 20% of changes in a project are commonly LSCs, i.e. written by people whose job is unrelated to that project. Without good tests this would be impossible.
- Train every three hours: (1) run 1,000 randomly selected tests per change; (2) bundle the passers into one "uber-change"; (3) run the union of all affected tests (can exceed six hours); (4) rerun each non-flaky failure against each change to find the culprit; (5) produce a per-change report that serves as evidence the shard is safe to submit.

### Case study: `scoped_ptr` to `std::unique_ptr`
- More than 500,000 references. At peak: over 700 independent changes touching more than 15,000 files per day; "today" sometimes 10x that.
- Long tail handled by hand (Hyrum's Law behaviours, races with other engineers, generated code).
- Technique: make the old type an alias of the new one, substitute textually, then delete the alias.

### Infrastructure
- **Policy and culture:** generating changes became cheap while reviewing stayed expensive, so a single engineer could burden many reviewers. Hence a lightweight approval process overseen by experienced engineers. Its goal is not to block LSCs; it sometimes says a cleanup is not worth it (e.g. fixing a common typo with no way to prevent recurrence). Code owners have come to accept they hold no veto over an approved LSC; a good FAQ and track record built trust.
- **Codebase insight:** Kythe semantic index, ClangMR, JavacFlume, Refaster for AST transformations; sed/shell for small ones. Human effort to generate the change should scale **sublinearly** with the codebase. Rule of thumb: above about 500 edits, learning the tools beats manual editing.
- **Change management (Rosie):** shards a master change into independently testable, reviewable, submittable pieces.
- **Language support:** type aliases and forwarding functions allow non-atomic migration; statically typed languages are much easier to change automatically than Python, Ruby or JavaScript.
- **Automatic formatters** are crucial: every generation tool runs the formatter as a separate pass so machine changes "fit in" with human code. Without them automated LSCs "would never have become the accepted status quo".
- Operation RoseHub (2017): volunteers sent more than 2,600 patches to open-source projects to fix the "Mad Gadget" Apache Commons vulnerability, sharding the work across more than 50 humans instead of tools.

### The LSC process
1. **Authorization:** a short document with the reason, estimated impact (number of shards), an FAQ and a proposed change description; domain review by the API owners; then an email list of about a dozen people gives feedback. Their most common change: send all reviews to a single **global approver**. Approval is liberal, often covers a family of related changes, and obvious ones can be fast-tracked. Rejected only when dangerous (e.g. all `NULL` to `nullptr`) or very low value (British vs. American spelling).
2. **Change creation:** fully automated so the change can be regenerated when users backslide or conflicts arise; output should look human-written.
3. **Sharding and submitting with Rosie:** shards by project boundaries and ownership; each shard goes through test, mail, submit. Rosie **caps the number of outstanding shards per LSC**, runs at lower priority, and negotiates acceptable load on shared test infrastructure.
   - **"Cattle versus pets":** treat each generated change as disposable; rejected or rolled-back shards are simply regenerated.
   - Testing: each shard runs every transitively dependent test; most affect fewer than 1,000 tests. Recently flaky tests are ignored for automated submission. Pre-existing presubmit failures are ignored; keeping their code free of them is the local owners' side of the social contract.
   - **Mailing reviewers:** an owners-detection service picks and weights reviewers from OWNERS files; unresponsive owners get extra reviewers added automatically. Some per-project checks (e.g. description format) are disabled for LSCs.
   - **Reviewing:** local owners tended to rubber-stamp LSCs, so changes go to local owners only when their context is needed; the rest go to the global approver, who uses **pattern-based tooling to auto-approve shards that match expectations** and examines only anomalies (merge conflicts, tool malfunctions).
   - Result: thousands of changes per day; symbol names and class locations no longer need to be permanent decisions.
4. **Cleanup:** define "done" (full removal vs. high-value references only), and use the Tricorder static-analysis framework to flag new uses of the deprecated thing at review time, which prevents backsliding.
- Footnote: the largest LSC series removed more than one billion lines in three days (an obsolete part of the repo that had moved).
- Conclusion: a few dozen engineers support tens of thousands of others with this process.

## Key quotes
1. "an LSC is any set of changes that are logically related but cannot practically be submitted as a single atomic unit." (What Is a Large-Scale Change?)
2. "Finding the root cause of a test failure in a change of 25 files is pretty straightforward; finding 1 in a 10,000-file change is like the proverbial needle in a haystack." (Testing)
3. "it caps the number of outstanding shards for any given LSC, runs at lower priority" (Sharding and Submitting)
4. "global reviewers use a separate set of pattern-based tooling to review each of the changes and automatically approve ones that meet their expectations." (Reviewing)
5. "Making LSCs means making a habit of making LSCs." (TL;DRs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: human review capacity is the binding constraint; size queues to it (I-010) | Cheap generation vs. expensive review is the stated reason for the approval committee; Rosie caps outstanding shards per LSC and adds reviewers when owners are slow | ✅ consistent; adds a per-campaign cap on open changes |
| F-006: classes of changes you'd merge anyway can take a low-effort lane; a model never lowers a lane | Google sends mechanical shards to one global approver who auto-approves pattern-matching shards with deterministic tooling; anomalies get human eyes | ✅ consistent (the approval is by fixed pattern tooling, not a model) |
| F-006 implication 4: cleanup agents with code-health tripwires | A static check at review time blocks reintroduction of the removed pattern (Tricorder) | ✅ consistent; the tripwire is the "done" condition of each cleanup |

## Relevance to our framework
- **(a) Pattern:** a cleanup is a **campaign**: one approved description (reason, shard estimate, FAQ, change description), a regenerable change split into small owner-scoped shards, a cap on open shards, one accountable approver for mechanical shards, and a lint that forbids the old pattern once it is gone.
- **(b) Lightest adoption:** no new kind. A cleanup campaign is one work item with an accountable human (I-008) whose approved brief is the authorization document; the `sre` agent (maintenance lane, [agents](../../../docs/agents/README.md)) produces shards as separate PRs, each counting against `maxOpenPRs` so the review budget (I-010) is the Rosie-style cap. The "done" step adds the anti-backsliding rule to the client's existing linter config, a normal reviewed change. Deterministic generation (codemod/recipe) is preferred over agent judgement where it exists, so each shard is regenerable ("cattle").
- **(c) Values:** serves *protect human attention* (small shards, one approver, cap on open work), *borrow proven parts* (the client's own linter and formatter do the anti-backsliding and "fit in" work) and *safe by structure* (fixed pattern checks, not a model, approve mechanical shards). It strains *thin by default* only if we built a Rosie; we should not, because forge PRs plus the existing queue already shard and cap. Note the chapter's preconditions (good tests, uniform formatting) mean the cleanup lane should be enabled per app only after onboarding finds a working baseline test command.
