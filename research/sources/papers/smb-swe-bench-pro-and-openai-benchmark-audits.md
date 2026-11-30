# SWE-Bench Pro: Can AI Agents Solve Long-Horizon Software Engineering Tasks? (+ OpenAI, "Why we no longer evaluate SWE-bench Verified" and "Separating signal from noise in coding evaluations")

> **Source record**
> - **ID:** S-540
> - **Author / org:** Xiang Deng, Jeff Da, Edwin Pan and 19 others (Scale AI). OpenAI (two research posts)
> - **Type:** paper (arXiv preprint) + articles
> - **Date:** 2025-09-21, v2 2025-11-14 (SWE-Bench Pro, arXiv 2509.16941); 2026-02-23 (OpenAI, Verified); 2026-07-08 (OpenAI, signal from noise)
> - **URL:** https://arxiv.org/abs/2509.16941 (HTML v2 read: https://arxiv.org/html/2509.16941v2) · https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/ · https://openai.com/index/separating-signal-from-noise-coding-evaluations/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: SWE-Bench Pro read through an extraction of the HTML (Table 4 failure-mode values were hard to parse; text figures recorded); both OpenAI posts read through extractions
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (SWE-Bench Pro CC BY 4.0; OpenAI posts copyrighted)

## Summary
SWE-Bench Pro is the benchmark closest to "real tickets in a small company's codebase": 1,865 human-verified tasks from 41 repositories, including a **commercial set of 276 tasks from 18 private startup codebases**. Reference fixes average 107 lines across 4.1 files. In the paper, frontier agents resolved ~42–44% of the public (copyleft) set but **under 20% of the private startup set** (best 17.8%). Without the human-written requirements and interface added to each task, GPT-5 fell from 25.9% to 8.4%. OpenAI then stopped reporting SWE-bench Verified (contaminated; 59.4% of audited hard problems had flawed tests or descriptions), recommended Pro, and in July 2026 retracted that too: about **30% of Pro tasks are broken**, including tests too weak to catch incomplete fixes, while public-split scores rose from 23% to 80% in eight months. Benchmarks therefore bound, rather than predict, results on a client's private code.

## Detailed notes
**SWE-Bench Pro (paper).**
- Sets: public 731 tasks (11 GPL/copyleft repos), held-out 858 (12 repos, private), commercial 276 (18 private repos bought from early-stage startups; results published, code not). 50–100 tasks per repo. Business apps, B2B services, developer tools.
- Tasks: at least 10 changed lines (1–10 line edits excluded); mean 107.4 lines over 4.1 files; 100+ tasks need 100+ lines. Notes 161 of 500 Verified problems need only 1–2 line changes.
- Each task is augmented by humans with a problem statement, **requirements** and an optional **interface**. Ablation: problem statement only vs full augmentation: GPT-5 (high) 8.4% vs 25.9%; Claude Opus 4.1 8.2% vs 22.7%.
- Public set (SWE-Agent, pass@1): Claude Sonnet 4.5 43.6%, Claude Sonnet 4 42.7%, GPT-5 (high) 41.8%, Claude Haiku 4.5 39.5%, Kimi K2 27.7%, GPT-OSS 120B 16.2%. With a 50-turn, $2 cap: GPT-5 (high) 25.9%, Opus 4.1 22.7%.
- Commercial set: Opus 4.1 17.8%, GPT-5 (high) 15.7%, Gemini 2.5 Pro 10.1%, Claude Sonnet 4 9.1%, GPT-4o 3.6%.
- Variation: Go and Python higher; JS/TS from near 0% to 30%+ by repo; some repos stay below 10% for every model; frontier models stay above 10% on tasks touching 10+ files.
- Failure modes (LLM-judged): Opus 4.1 mostly wrong solutions (35.9%) and syntax errors (24.2%); Sonnet 4 context overflow (35.6%) and endless file reading (17.0%); others tool errors.
- Tests: fail-to-pass plus pass-to-pass; gold tests run repeatedly, flaky tasks dropped; fail-to-pass tests human-checked. The authors admit valid solutions may still fail the tests.

**OpenAI, February 2026 (Verified).**
- Audit of 138 problems o3 did not reliably solve; six+ engineers per case. 59.4% had material issues in tests or description: 35.5% overly narrow tests rejecting correct fixes, 18.8% overly wide tests checking unspecified behaviour, 5.1% other.
- Contamination: every frontier model tested could reproduce the gold patch or verbatim details for some tasks; models that had seen a task passed it more often. SOTA rose 74.9% → 80.9% in six months, read as training exposure. Stopped reporting Verified; recommended Pro, where contamination was rarer and no model reproduced a full gold patch.

**OpenAI, July 2026 (Pro audit).**
- Public Pro scores rose from 23.3% to 80.3% in eight months.
- Pipeline flagged 200 tasks (27.4%) broken; five engineers per flagged task labelled 249 (34.1%). Categories: overly strict tests, underspecified prompts, **low-coverage tests** (incomplete fixes pass; 9.4% of the benchmark per humans), misleading prompts.
- Advice: PR tests are written for one change, not as implementation-agnostic standards, so should not be reused as-is; build new benchmarks with experienced engineers; use AI to audit prompts, tests and traces. Retracts the recommendation to adopt Pro.

## Key quotes
1. "SWE-bench Verified is increasingly contaminated and mismeasures frontier coding progress." (OpenAI, Feb 2026)
2. "we retract our earlier recommendation to adopt SWE-Bench Pro." (OpenAI, Jul 2026)
3. "no model was able to produce a complete verbatim gold patch." (OpenAI, Feb 2026, on Pro)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-410 uses SWE-bench Verified cost-per-task data | Verified is contaminated and ~60% of audited hard tasks are flawed; cost data may still hold, accuracy figures should not be quoted as capability | ⚠️ use Verified only for cost, not success rates |
| Onboarding: readiness level 3 "Verifiable" needs passing tests and CI | Pro shows test suites written for one change pass incomplete fixes (low coverage) and reject correct ones (over-strict) | ⚠️ "tests exist" is not "tests verify" |
| Value design: judge against the client's own baseline, not vendor bands | Public scores move 23% → 80% in months and are partly contamination; private startup code scores far lower | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** on **private small-company code**, expect agent resolve rates far below public leaderboards (Pro: under 20% on startup repos when public was ~40%), and expect the biggest lever to be **the written requirements and interface** given with the ticket (3× in the ablation), not the model.
- **(b) Lightest adoption:** the `core:plan` / brief step should always emit explicit requirements and the interface (function names, routes, schemas) before a run, which our brief already approximates; record which tickets had them so the heartbeat can show success with and without. Never quote public benchmark numbers in client proposals or the value note.
- **(c) Values:** serves *the client owns it* (only their code measures) and *protect human attention* (a good brief up front is cheaper than review later). Strains *thin by default* only if we built our own benchmark; we should not: shadow mode on the client's real tickets (F-006) is the uncontaminated eval.
