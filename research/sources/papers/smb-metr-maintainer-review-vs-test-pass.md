# Many SWE-bench-Passing PRs Would Not Be Merged into Main (+ "Research Update: Towards Reconciling Slowdown with Time Horizons", algorithmic vs holistic evaluation)

> **Source record**
> - **ID:** S-539
> - **Author / org:** METR. Parker Whitfill, Cheryl Wu, Joel Becker, Nate Rush (2026 note); David Rein (2025 update)
> - **Type:** paper (research note and research update)
> - **Date:** 2026-03-10 (note); 2025-08-12/13 (update)
> - **URL:** https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/ · https://metr.org/blog/2025-08-12-research-update-towards-reconciling-slowdown-with-time-horizons
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both pages read through a text extraction; per-model merge rates and the rejection-reason breakdown exist only in figures and were not read
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (copyrighted)

## Summary
METR asked real maintainers whether test-passing agent patches would be merged. In the 2026 note, four maintainers of scikit-learn, Sphinx and pytest blindly reviewed 296 agent patches (Claude 3.5 Sonnet to Claude Sonnet 4.5 and GPT-5) plus 47 original human patches: maintainer merge rates ran **about 24 points below the automated grader** after normalising to the human baseline (35 points raw), so **roughly half of grader-passing patches would not be merged**. In the 2025 update, Claude 3.7 Sonnet passed the maintainers' tests on 38% of 18 real issues from METR's RCT repos, but **none of the reviewed PRs was mergeable as-is**; even test-passing ones needed about 26 minutes of human work, mostly for missing tests, docs and lint. This is the most direct evidence that "tests pass" overstates "finished to merge", and that the gap is mostly in tests, docs and code quality rather than core logic.

## Detailed notes
**2026 note: method.**
- 4 maintainers (2 scikit-learn, 1 Sphinx, 1 pytest), covering 3 of 12 SWE-bench Verified repos and 95 of 500 issues. Recruited by cold email, paid hourly with a quality bonus.
- 296 agent patches from Epoch AI's benchmarking hub; only grader-passing patches were reviewed; grader failures counted as maintainer failures. 47 golden (originally merged) human patches as the noise baseline; half reviewed.
- Blind review on GitHub in waves; **no CI**, and maintainers told to ignore testing requirements. Outputs: accept / request changes, reason, progress estimate 0–100%, time, confidence.

**2026 note: results.**
- Golden patches accepted ~68%, average progress ~90%.
- Normalised level gap: maintainer merge rate ~24.2 points below grader (SE 2.7). Raw gap 34.9 points; raw maintainer rates one-third to one-half of grader pass rates.
- Trend: maintainer rates improved ~9.6 points/year slower than grader (weak evidence, 10% level).
- By repo: scikit-learn gap 18.3, Sphinx 23.3, **pytest 43.1** points.
- Rejection reasons ordered from least to most serious: code quality, other, breaks other code, core functionality, fails grader. Newer models shift failures from functionality toward code-quality-only; GPT-5 notably weaker on code quality than the Anthropic models.
- Time horizons: grader-based 50% horizon for Sonnet 4.5 ~50 minutes vs ~8 minutes by maintainer review (~7×).
- Caveats: one benchmark subset and one harness; no CI; static (no iteration with reviewer feedback, which real development has); old issues; newest model Sonnet 4.5. The authors say this is not a capability limit and better elicitation could fix many quality issues.

**2025 update.**
- 18 issues: 15 from stdlib-js (~8M lines), 3 from hypothesis (~100k lines); human maintainers took 20 minutes to 4 hours (mean 1.3 h). Claude 3.7 Sonnet in a basic Inspect ReAct scaffold, one run per task.
- Test pass rate 38% (±19%); none of the manually reviewed PRs mergeable as-is.
- Human fix time: ~42 minutes on average; ~26 minutes for test-passing runs (min 15), about a third of the human's own time.
- Failure categories (failing runs n=11 / passing runs n=4): core functionality 100% / 25%; **test coverage 91% / 100%**; documentation 89% / 75%; lint/format/types 73% / 75%; other quality 64% / 50%. Every PR had at least three categories.
- Caveat from the authors: large, mature repos with strict standards; the gap "may be smaller in less demanding projects".

## Key quotes
1. "Our results indicate that a naive interpretation of benchmark scores may lead one to overestimate how useful agents are" (2026 note)
2. "We are not claiming that agents have a capability limitation that prevents them from passing maintainer review." (2026 note)
3. "none of them are mergeable as-is" (2025 update)
4. "algorithmic scoring based on unit tests overestimates model capabilities." (2025 update)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006: humans get a brief with evidence; failed checks lower merge odds (S-137) | Even with all target tests passing, about half of patches fail review; the main gaps are missing tests, docs and quality | ✅ supports evidence beyond "CI green" |
| Onboarding §4: level 4 "Trusted" needs contract or end-to-end checks as required status checks | Consistent: tests written for one change are a weak proxy for mergeability | ✅ consistent |
| S-429 (METR RCT) slowdown | METR reads the review gap as part of the explanation of the slowdown | ✅ consistent (same group) |

## Relevance to our framework
- **(a) Pattern:** "tests pass" is a **ceiling, not a measure**: real mergeability is about half of test-pass in strict repos, and the missing half is mostly the agent's own tests, docs, lint and project conventions. The right success metric is "merged without a human edit", next to "merged".
- **(b) Lightest adoption:** make the `verify-<app>` skill (onboarding §7) check the four cheap gaps METR lists (tests for changed lines, docs touched where the area requires it, lint/format/types, conventions) before a PR opens, and record **merged-unchanged vs merged-after-edit** per task class in the run log (F-006 implication 3 already records "approved unchanged, edited"). For Q13, quote: agents pass tests on far more tickets than they finish; plan on roughly half of test-passing agent PRs needing a human touch in a strict repo.
- **(c) Values:** serves *protect human attention* (block the cheap misses before review) and *safe by structure* (a fixed check, not a prompt, decides "ready"). Note the caveat cuts the other way for small, weakly tested client repos: the gap may be smaller because standards are lower, which is not the same as better code.
