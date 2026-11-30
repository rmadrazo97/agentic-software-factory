# Don't Touch My Code! Examining the Effects of Ownership on Software Quality

> **Source record**
> - **ID:** S-249
> - **Author / org:** Christian Bird, Nachiappan Nagappan, Brendan Murphy (Microsoft Research), Harald Gall (University of Zurich), Premkumar Devanbu (UC Davis)
> - **Type:** paper (ESEC/FSE 2011) (folder: `papers/`)
> - **Date:** September 2011
> - **URL:** https://www.microsoft.com/en-us/research/publication/dont-touch-my-code-examining-the-effects-of-ownership-on-software-quality/ (PDF: https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/bird2011dtm.pdf). Replication checked: https://www.microsoft.com/en-us/research/publication/code-ownership-and-software-quality-a-replication-study/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full paper read (6 pages; figure text partly garbled in extraction). Replication (Greiler, Herzig, Czerwonka, MSR 2015): abstract only
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted, ACM)

## Summary
Using Windows Vista and Windows 7, the authors show that simple **ownership metrics mined from commit history** relate to quality: components with many **minor contributors** (each under 5% of the commits) have more pre- and post-release failures, and a higher share for the top owner goes with fewer failures, even after controlling for size, churn and complexity. About half the time, a minor contributor to a component is a major contributor to a component that depends on it, i.e. people reach into neighbouring code to get their own work done. The paper turns this into policy: review minor contributors' changes harder, route changes through experienced owners, and point QA at low-ownership components. Unlike size or complexity, ownership can be changed by process, which is why it matters.

## Detailed notes

### Motivation
- Human factors drive quality; within Microsoft, more people on a binary meant more failures. With no clear point of contact, communication breaks down and interfaces drift.
- Ownership is **actionable**: if it matters, enforce strong ownership and watch inexperienced contributions; if not, remove ownership bottlenecks.

### Metrics (per component = compiled binary)
- Proportion of ownership of a contributor = their commits / all commits to the component.
- **Minor contributor:** under 5% ownership; **major:** 5% or more (sensitivity analysis from 2% to 10% gave similar results).
- Metrics: **Minor** (number of minor contributors), **Major**, **Total**, **Ownership** (share of the top contributor).
- Commits, not lines, are counted: each commit is an "exposure" to the code; commit counts and lines correlated above 0.9 in prior work and in Windows.

### Results
- Minor, Total and Ownership correlate with pre- and post-release failures; Minor correlated more strongly than classic metrics in several cases.
- Regression: size, churn and complexity alone explained 26% (pre-release) and 29% (post-release) of failure variance in Vista; adding Minor raised this to 46% and 41%. Ownership added smaller but mostly significant gains; Major had little effect.
- Summary of findings: (1) number of minor contributors has a strong positive relationship with failures, controlling for size, churn, complexity; (2) higher top-owner share goes with fewer failures, a smaller effect; (3) ownership relates more to pre-release than post-release failures; (4) effects on Windows 7 post-release failures were much weaker (few failures reported).

### Why minor contributors exist
- Almost everyone is a major contributor somewhere and a minor contributor elsewhere (a sign of strong ownership culture).
- Using a binary dependency graph of Vista: 52% of binaries had a minor contributor who was a major contributor to a binary with a dependency relationship to it, against an average of 24% (max 32%) in 10,000 randomly rewired networks. So reaching into dependencies, often while fixing bugs, is a main cause.
- Removing minor-contribution edges from a contribution network sharply reduced the power of a network-based failure predictor (Pinzger et al.), showing that minor contributions carry the signal.

### Recommendations (for settings with strong ownership)
1. Review changes by minor contributors with more scrutiny, ideally by major contributors.
2. Potential minor contributors should ask an experienced owner to make the change instead.
3. Give QA priority to low-ownership components; combine Minor and Ownership with code metrics.
- The authors stress context: Microsoft has strong ownership; results may not hold where ownership is not stressed (many OSS projects).

### Replication (abstract only)
- Greiler, Herzig and Czerwonka (MSR 2015) replicated on four Microsoft products at file and directory level, noting that Foucault et al. had questioned the link for open source; they confirmed that ownership correlates with quality and classified buggy files with median precision 0.74 and recall 0.38 (directory level: 0.76 and 0.60).

## Key quotes
1. "ownership is something that can be deliberately changed by modifying processes and policies." (§1)
2. "Changes made by minor contributors should be reviewed with more scrutiny." (§8, recommendation 1)
3. "Components with low ownership should be given priority by QA resources." (§8, recommendation 3)
4. "As our measures of ownership are cheap and lightweight" (§9, conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding 1b: single-owner areas become suggested `Policy.areas` with stricter merge tiers | This paper points the other way for *contributors*: risk is highest where many low-share contributors touch a component; strong single ownership is associated with fewer failures. A sole owner is a bus-factor risk (S-248), not a defect risk | ⚠️ refine: stricter tiers for *changes by non-owners* and for low-ownership components; single-owner areas need a second reviewer for knowledge sharing |
| F-003: "the person who prompted a change can never be its only approver" | Consistent: the paper recommends that experienced owners inspect changes by minor contributors | ✅ consistent |

## Relevance to our framework
- **(a)–(d) in brief:** (a) ownership per area is part of the onboarding history report; (b) "component" = an `apps` entry or `Policy.areas` path, no new declaration; (c) cross-app changes are the paper's "major-minor-dependency" pattern and need the other app's owner; (d) commit counts per path work for any stack.
- **The factory's agents are, by definition, minor contributors everywhere.** Their commits have no history in the component. This paper is the strongest argument that agent changes in a component should be reviewed by that component's major contributors (mined from history), not by whoever is free.
- **Compute at onboarding:** per area: top-owner share, number of minor and major contributors (5% threshold, commit-based), and the list of major contributors. Exclude bots and the factory's own identity, and merge identities first.
- **Feed policy and routing:** suggested reviewers for an area = its active major contributors (proposed as `CODEOWNERS` additions in the onboarding PR, F-003); low-ownership areas get stricter merge tiers or are excluded from auto-merge; a change reaching across a dependency into another area (the "major-minor-dependency" pattern) gets that area's owner as a required reviewer.
- **Feed skills:** the planning skill should prefer asking an area's owner (via the "Needs you" channel) over editing an unfamiliar dependency, mirroring recommendation 2; the multi-app design should treat a change in another app as this pattern.
- **Stack-agnostic:** commit counts per path are language-independent; "component" maps to our `apps` and `areas`.
- **Caution:** results come from a strong-ownership culture; the history report should state how ownership looks in this client (concentrated vs. collective) and the policy suggestion should follow that, not assume Microsoft's model.
