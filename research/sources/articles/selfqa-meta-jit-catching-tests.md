# The Death of Traditional Testing: Agentic Development Broke a 50-Year-Old Field, JiTTesting Can Revive It (+ "Catching Bugs Before They Land: JiTTesting's Human-on-the-Loop Approach at Full Scale" and the FSE 2026 paper)

> **Source record**
> - **ID:** S-153
> - **Author / org:** Mark Harman (Meta, Feb post); Sreeja Thummala, Sophie Zeng, Mark Harman, Weini Liu, Eric Liu (Meta, Oct post); paper by Becker, Chen, Cochran, Ghasemi, Gulati, Harman, Haluza, Honarkhah, Robert, J. Liu, W. Liu, Thummala, Yang, Xin, Zeng
> - **Type:** article (company engineering blog, two posts) + paper abstract (folder: `articles/`)
> - **Date:** 2026-02-11 (post 1); 2026-10-29 (post 2); paper arXiv 2601.22832 v1, 2026-01-30 (FSE 2026 industry track)
> - **URL:** https://engineering.fb.com/2026/02/11/developer-tools/the-death-of-traditional-testing-agentic-development-jit-testing-revival/ ; https://engineering.fb.com/2026/10/29/security/catching-bugs-before-they-land-jittestings-human-on-the-loop-approach-at-full-scale/ ; https://arxiv.org/abs/2601.22832
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ both blog posts read in full (figures and tables not visible); 🟡 paper: abstract only
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Meta argues that agentic development breaks the classic model of a hand-written, maintained test suite: code changes too fast, and maintenance plus false positives become unaffordable. Its answer is **Just-in-Time "catching" tests**: for each risky diff, LLMs infer the change's intent, imagine how it could go wrong (mutants), generate tests that fail on the diff, and filter candidates with an LLM-judge ensemble plus a deterministic rule-based filter. The tests are never committed or maintained, and engineers only see a report when a likely real bug is caught. In production, Meta reports 589 engineers engaged, a 60% true-positive rate, and 74 serious privacy bugs caught at diff time in H1 2026. It is the strongest evidence that a factory can build *throwaway, change-specific* tests instead of growing a permanent suite.

## Detailed notes

### Post 1 (Feb 2026): the case for JiT tests
- Traditional testing: static suites, manual authoring, ongoing maintenance; authors must anticipate future changes, so tests catch nothing or fire false positives. Agentic development pushes that burden "to breaking point".
- A Catching JiTTest is bespoke to one change, generated "the moment a pull request is submitted", and gives engineers a report about unexpected behaviour changes without reading or writing test code.
- Steps: code lands → infer intent → create mutants (faults deliberately inserted) → generate and run tests to catch them → rule-based and LLM-based assessors keep true positives → engineers get a report.
- Properties: generated per change, not stored in the codebase (no maintenance); robust to intended updates; adapt as code changes; human review only when a bug is caught.

### Post 2 (Oct 2026): production deployment
- Contrast with LLM code review: JiTTests produce *executable* evidence of a concrete behavioural difference; more compute, but they catch bug classes review misses.
- Pipeline in five stages:
  1. **Targeting:** overnight, on spare capacity, on the previous day's diffs judged risky by a mechanism similar to Diff Risk Score.
  2. **Generation:** a "dodgy diff" workflow (treat the diff itself as a mutant; generate tests distinguishing it from its parent) and an "intent-aware" workflow (infer intent from code, title and summary; describe risks; build mutants per risk; generate tests to kill them; run them on the real diff). Failing tests are "weak catches".
  3. **LLM-as-Judge:** an ensemble of several frontier LLMs classifies weak catches using the test code, failure output/trace, diff and inferred intent.
  4. **RubFake:** a rule-based, deterministic false-positive filter; with the judges it ranks candidates.
  5. **Human-on-the-loop:** only highly ranked candidates reach engineers. Engineers "set criteria and review outcomes at an aggregate level" instead of supervising each output; they mainly confirm whether a behaviour change was intended.
- Reported impact: 589 engineers (64% of outreach) engaged; 60% true-positive rate reported by them; 74 SEV privacy bugs caught at diff stage in H1 2026, with privacy SEVs down 20% in that period.

### Paper abstract (Jan 2026)
- Catching tests are designed to *fail* on bugs before landing, unlike hardening tests that pass at generation time; studied on large backend systems.
- 22,126 generated tests analysed. Code-change-aware generation improved candidate catches 4× over hardening tests and 20× over coincidentally failing tests. Rule- and LLM-based assessors cut human review load by 70%.
- 41 candidate catches reported to engineers; 8 confirmed true positives, 4 of which would have caused serious failures.

## Key quotes
1. "Catching JiTTests require no test maintenance and no test code review" (post 1, What it is)
2. "They only require human review when a bug is actually caught." (post 1, Why it matters)
3. "human engineers set criteria and review outcomes at an aggregate level rather than supervising every output." (post 2, Stage 5)
4. "Engineers define success criteria early, let AI execute the testing, monitor the outcomes at an aggregate level, and intervene at the policy level rather than per item." (post 2, Why it matters)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: human review capacity is the binding constraint | Meta designs the test system around it: judges and filters cut review load (paper: −70%), humans review in aggregate | ✅ consistent |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** for *checking a change*, the factory can generate throwaway, diff-specific tests (intent → risks → mutants → tests) instead of growing a permanent suite. Only the ones that catch something and are confirmed get promoted into the repo. This keeps client test suites from bloating with agent-written tests.
- **(b) Choosing the method:** selection runs on *risk*: only diffs above a risk score get the expensive JiT pass. That maps onto our risk tiers (F-003): high-risk tiers trigger generated catching tests; low-risk tiers rely on existing CI.
- **(c) Evidence:** the evidence is an executable failing test plus trace, diff and inferred intent, ranked by judges. A human answers only "was this behaviour change intended?". That question format is a good model for "Needs you" items. "Human-on-the-loop" (set criteria, review in aggregate) is the governance stance to borrow.
- Caveat: numbers are Meta's own and from a very large backend monorepo; not yet shown for small client codebases.
