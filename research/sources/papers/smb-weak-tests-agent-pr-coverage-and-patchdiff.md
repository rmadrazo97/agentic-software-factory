# Test Coverage Analysis of Agentic Pull Requests (+ "Are 'Solved Issues' in SWE-bench Really Solved Correctly? An Empirical Study")

> **Source record**
> - **ID:** S-542
> - **Author / org:** Atish Kumar Dipongkor, Kevin Moran (University of Central Florida), Talank Baral, Wing Lam (George Mason University). Second: You Wang, Michael Pradel, Zhongxin Liu
> - **Type:** paper (arXiv preprint; the second is listed in the ICSE 2026 research track)
> - **Date:** 2026-07-20 (arXiv 2607.18057); 2025-03-19, v2 2025-09-09 (arXiv 2503.15223)
> - **URL:** https://arxiv.org/html/2607.18057 · https://arxiv.org/abs/2503.15223
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: coverage paper read through an extraction of the HTML plus the abstract; PatchDiff from the abstract only (full paper not read)
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (both under the arXiv non-exclusive licence)

## Summary
Two studies of what happens to agent "success" when the tests are weak. Dipongkor et al. instrument real agent PRs from AIDev and find that existing tests cover only **27% of the lines agents change in Python** (61.5% in Java), that **64.8% of merged Python agent PRs have no changed line executed by any test**, that agents include test changes in only half of PRs that touch tested code, and that the tests they add raise coverage in only about a quarter to a third of cases. Wang, Pradel and Liu show the benchmark side: on SWE-bench Verified, 29.6% of test-passing ("plausible") patches behave differently from the human fix, 28.6% of those are certainly wrong, and weak validation inflates reported resolution by 6.2 points. On a weakly tested codebase, then, "merged" and "passed" are mostly unverified, and the agent's own tests do not close the gap without a coverage check.

## Detailed notes
**Dipongkor et al. (coverage of agent PRs).**
- Sample: 4,882 agent PRs from AIDev v3 (532 Java, 4,350 Python) by Codex, Copilot, Cursor, Claude Code and Devin. Coverage analysis on merged PRs from repos with 10+ agent PRs that could be built and instrumented: 10 of 14 Java and 34 of 55 Python repos (213 Java, 1,664 Python PRs). Many repos could not be built at all.
- Method: JaCoCo / pytest-cov over the full test suite; **diff coverage** of added executable lines; agent test patches reverse-applied to isolate their gain; added lines classified by construct (srcML).
- Tests included: 2,176 of 4,387 PRs that change code under test (49.6%) include test changes; without test changes 53.0% (Java), 44.3% (Python).
- Existing-test coverage of changed lines: Java 61.5% aggregate (median PR 71.1%; 34.3% fully covered). Python 27.0%; 64.8% of PRs have zero changed lines covered.
- Agent-written tests raise coverage in 35.9% of Java (+15.6 points mean, 70.5% → 86.1%) and 22.5% of Python Code+Tests PRs (+9.6 points, 24.8% → 34.5%). Gains largest for feat PRs, small for fix, none for docs, refactor, chore, perf, style, ci.
- Error handling is the blind spot: try/catch lines missed 86.0% (Java) and 81.0% (Python).
- Failure modes: in non-improving Java PRs agents deleted more tests than they added (82 vs 31); in 74.8% of non-improving Python PRs the added tests missed the agent's own changed lines.
- No analysis linking coverage to merge acceptance (only merged PRs studied). The Java repos analysed are smaller and less popular than the full Java set.
- Recommendations: coverage-aware development, coverage feedback loops for agents, benchmarks that measure test quality.

**Wang, Pradel, Liu (PatchDiff).**
- Patches from three state-of-the-art issue-solving tools on SWE-bench Verified, compared with human ground-truth patches using PatchDiff (LLM-generated differential tests guided by call traces).
- 7.8% of all patches count as correct while failing the developer-written test suite (SWE-bench runs only the test files touched by the original PR).
- 29.6% of plausible patches behave differently from the ground truth: 46.8% of differences from similar but divergent implementations, 27.3% from patches that change more behaviour than the ground truth.
- Manual inspection: 28.6% of divergent patches certainly incorrect. Net inflation of reported resolution rates: 6.2 absolute points.

## Key quotes
1. "Existing tests provide an incomplete safety net" (Dipongkor et al., abstract)
2. "a patch may pass the tests but nevertheless fail to match the developers' expectations." (Wang et al., abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding §4 level 3 "Verifiable": no failing tests, CI on every PR | A green suite can execute none of the changed lines (64.8% of merged Python agent PRs) | ⚠️ level 3 does not check that tests reach the change |
| Onboarding §2: "later runs must add no new failures against the baseline" | Necessary but weak: with low coverage, no new failures is the expected result even for wrong changes | ⚠️ add diff coverage |
| F-006 auto-merge "docs/tests/format-only" | Agent-added tests often miss the agent's own lines or delete tests | ⚠️ test-only agent changes need a coverage check |

## Relevance to our framework
- **(a) Pattern:** on weakly tested code, **diff coverage of the agent's own change** is the readiness signal that matters, not "tests exist" or "CI green". It is a cheap fixed check, it works per PR, and it catches the most common failure (agent tests that don't touch its change, untested error paths).
- **(b) Lightest adoption:** add diff coverage (borrowed tools: pytest-cov / JaCoCo / the client's existing coverage step plus a diff-cover style check) as one optional required status check, and as a fixed input to merge tiers: a change whose changed lines are not executed by any test can never reach auto-merge, whatever its class. Onboarding records baseline coverage at step 2; a "weakly tested" app (low baseline coverage) gets a test-backfill work item class as its first agent work, which is also a class agents do reasonably well.
- **(c) Values:** serves *safe by structure* (a fixed, unfoolable check sets the lane ceiling) and *borrow proven parts*. Strains *thin by default* slightly (one more check), justified by a named safety gap: on weakly tested SMB code, merge without coverage is merge without evidence (*protect human attention*: the brief should show "changed lines covered: N%").
