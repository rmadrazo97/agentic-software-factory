# Piranha: Reducing Feature Flag Debt at Uber (+ "Introducing Piranha: An Open Source Tool to Automatically Delete Stale Code")

> **Source record**
> - **ID:** S-403
> - **Author / org:** Murali Krishna Ramanathan, Lazaro Clapp, Rajkishore Barik (Uber), Manu Sridharan (UC Riverside). Blog post by Manu Sridharan, Rajkishore Barik and Lazaro Clapp (Uber Engineering).
> - **Type:** paper (ICSE-SEIP 2020 industry paper), plus a company engineering blog post
> - **Date:** paper: ICSE-SEIP '20 (May 2020); blog: 2020-03-17
> - **URL:** https://doi.org/10.1145/3377813.3381350 (PDF read from the author's site: https://manu.sridharan.net/files/ICSE20-SEIP-Piranha.pdf) · blog: https://www.uber.com/blog/piranha/ · code: https://github.com/uber/piranha
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the paper PDF was read as extracted text (abstract, introduction, background, challenges, pipeline, evaluation text and recommendations; charts were only partly legible as text, so per-chart values are not recorded). The blog post was read through a summarising fetch, not as raw text. The later Polyglot Piranha work in the same repo was not read.
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (copyrighted)

## Summary
Uber built Piranha, an AST-based refactoring tool that deletes the code behind stale feature flags (the dead branch, unreachable helpers and obsolete tests), and wrapped it in a weekly pipeline. The pipeline asks the flag-management system which flags are stale, generates one cleanup diff per flag, assigns it to the flag's owner as reviewer, opens a tracking task, and a bot nags until it is handled. From Dec 2017 to May 2019 it produced cleanup diffs for 1,381 flags (17% of all flags, about 71 KLoC deleted); 65% landed without changes, over 85% compiled and passed tests, and 75% were processed within a week. The paper's main lessons are about the workflow around the tool: periodic generation, owner assignment, reminders, flag expiry dates, and coding guidelines that make flags mechanically removable.

## Detailed notes

### Problem (sections 1 to 3)
- Feature flags (rollout, A/B, kill-switch, parameter) add control paths, test burden and risk; leftover flags can be re-enabled by mistake. The paper cites the Knight Capital incident (dead code revived by repurposing a flag) as the extreme case.
- A flag is **stale** when its purpose is resolved (e.g. 100% rolled out, or rolled back to control). Then the losing branch, newly unreachable code and obsolete tests should go.
- Why it does not happen by itself: ambiguous staleness data in the flag system, ownership churn (owners changed teams or left), and **no developer incentive** to clean up.
- Flag APIs come in three kinds: boolean (`isTreated`), update, and parameter (non-boolean values; not handled, as rare and costly).

### Tool (section 4)
- Inputs: flag name, expected behaviour (treated or control), flag author. It rewrites flag API calls to constants, simplifies boolean expressions by partial evaluation, deletes dead branches, does "deep cleaning" of variables and wrapper methods derived from the flag, and deletes or de-annotates tests depending on whether their flag annotation matches the kept behaviour.
- Built iteratively around observed coding patterns rather than with full reachability analysis.
- Three implementations: PiranhaJava (Error Prone plugin), PiranhaSwift (SwiftSyntax), PiranhaObjC (Clang plugin). The blog reports diff generation takes under 3 minutes.

### Workflow (section 4 and blog)
- A **weekly pipeline** queries the flag system for flags unmodified for a configurable period (example: 8 weeks; each team sets its own), runs Piranha, and opens a diff with the **flag owner as reviewer**. About 95% of diffs came from the pipeline, 5% from manual runs.
- A **task** is created per stale flag and linked to the diff, so cleanup sits in the developer's normal task list "similar to any other new feature or bug fixing task".
- The owner can land the diff, edit it, or abandon it and mark the flag not stale.
- **PiranhaTidy**, a reminder bot, periodically comments on open Piranha tasks.

### Results (section 5, Dec 2017 to May 2019)
- Cleanup diffs for 1,381 flags (17% of flags); about 71 KLoC deleted; roughly 1% codebase reduction; about 200 developers (197) interacted with the diffs.
- 65% of diffs landed without manual changes; over 85% compiled and passed tests; about 80% touched more than one file.
- Developers acted on 88% of diffs (landed or deliberately abandoned because the flag was not yet stale); 75% were processed within a week; roughly 40% within a day or two, which the authors link to avoiding merge conflicts as diffs age.
- Most diffs needed **several reminders**, and after a reminder 86% landed within five days. The authors conclude reminders work and that some flags had not been cleaned earlier because they were not yet stale.
- Automation rates differed by language: PiranhaObjC diffs needed no manual change for about 94% of flags and could land large (>500-line) deletions unchanged, attributed to code there following flag-coding guidelines.
- **Debt returns:** a large Objective-C cleanup in Apr 2018 was followed by debt building up again within months, needing another run in Oct 2018. This is what motivated the always-on pipeline. Spikes also came from team "fixit weeks".

### Recommendations (section 6)
- **Precise flag data:** an **expiry date** set when the flag is created, and an accurately tracked owner (reassign on team change), so tools can act without confusing developers.
- **Coding guidelines** so cleanup needs no manual work: boolean flag APIs only, call them directly inside conditionals, avoid storing or wrapping the result across classes, put flag-specific code inside the conditional or annotate flag-specific helpers, name tests by functionality and annotate them with flag and behaviour.
- **Workflow:** run cleanup periodically; surface outstanding stale-flag diffs in the developer's workflow (e.g. the IDE).

## Key quotes
1. "65% of the diffs landed without any changes" (Abstract)
2. "The diff is assigned to the author of the flag for further processing, who can land it after performing any additional refactorings." (Abstract)
3. "the owner of the flag should also define an expiry date for the flag." (Section 6)
4. "We run Piranha at Uber in an ongoing pipeline for our Android and iOS codebases." (blog, via summarising fetch)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006 implication 4: cleanup agents (dead code, duplication) belong to maintenance | A standing weekly cleanup pipeline, not a one-off sweep, was needed because flag debt grew back within months | ✅ consistent; adds evidence that one-off cleanups decay |
| Agent requests: every agent-raised item has a dedupe key, expiry and an accountable human | Piranha opens one diff plus one task per flag (natural key), assigned to the flag owner, who can land or abandon it and mark the flag not stale | ✅ consistent pattern (pre-LLM) |
| I-008: accountable human per item | The flag author is the default reviewer and owner of the cleanup task; ownership churn is named as a key obstacle | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** a **staleness signal from the system of record** (flag unchanged for N weeks) triggers **one small diff per item, assigned to the item's owner**, tracked as a normal task, with reminders; the owner can say "not stale yet" and the item rests. Expiry dates set at creation make later cleanup mechanical.
- **(b) Lightest adoption:** a `schedule` trigger running the `raise` skill (agents design) that reads the client's flag tool and raises one batched item per scan, keyed by flag name (dedupe key), with "not stale" as the close reason that blocks the key (agent requests already block a closed key for 90 days). Once accepted, the `sre` agent writes the diff; deterministic tools (Piranha or a codemod) where the language is supported, otherwise the agent. Add one line to the `core:spec` skill: a new flag gets an owner and expiry date in the brief. No reminder bot: the "Needs you" digest already re-surfaces open items, and expiry handles neglect.
- **(c) Values:** serves *the client owns it* (signal comes from the client's own flag tool; we store nothing), *protect human attention* (one small diff per flag to the one person who knows), and *borrow proven parts* (Piranha is Apache-2.0 open source). Strains *protect human attention* if raised for every stale flag at once: the open cap (`ceilings.maxOpenRaised`) has to bound it, as Piranha's 88%-acted-on rate came with repeated reminders.
