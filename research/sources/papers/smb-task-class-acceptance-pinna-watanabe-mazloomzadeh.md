# Comparing AI Coding Agents: A Task-Stratified Analysis of Pull Request Acceptance (+ "On the Use of Agentic Coding: An Empirical Study of Pull Requests on GitHub" and "How Do AI Coding Agents Contribute to Software Development? An Empirical Study of Agentic Pull Requests")

> **Source record**
> - **ID:** S-538
> - **Author / org:** Giovanni Pinna, Jingzhi Gong, David Williams, Federica Sarro (Trieste, KCL, UCL). Second: Miku Watanabe, Hao Li, Yutaro Kashiwa, Brittany Reid, Hajimu Iida, Ahmed E. Hassan (NAIST, Queen's). Third: Iren Mazloomzadeh, Mohammad Mehdi Morovati, Foutse Khomh (Polytechnique Montréal)
> - **Type:** paper (MSR '26; arXiv preprint; POMACS 2026)
> - **Date:** 2026-02-09 (Pinna, arXiv 2602.08915); 2025-09-18, v3 2026-02-09 (Watanabe, arXiv 2509.14745); 2026-07-23 (Mazloomzadeh, arXiv 2607.21832)
> - **URL:** https://arxiv.org/html/2602.08915v1 · https://arxiv.org/html/2509.14745v3 · https://arxiv.org/html/2607.21832
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Pinna read through an extraction (Figure 2's per-agent task matrix is an image; only rates named in the text recorded); Watanabe read to ~85% of the HTML; Mazloomzadeh read to ~40% of the HTML (RQ3 values, threats and conclusions not read)
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (Pinna and Watanabe CC BY 4.0; Mazloomzadeh arXiv licence)

## Summary
Three real-world studies of agent PRs, all in open-source GitHub repos, that break acceptance down **by task class**. Pinna et al. (7,156 reviewed PRs, five agents, 100+ star repos) find **task type is the dominant factor**: chore 84%, docs 82%, style 78%, ci 75%, build 73%, refactor 71%, feat 66%, fix 66%, test 62%, perf 55%; the spread between task types exceeds the spread between agents in most categories. Watanabe et al. (567 Claude Code PRs in 157 repos with 10+ stars, matched with human PRs by the same authors) find 83.8% merged vs 91.0% for humans, and **only 54.9% of merged agent PRs went in unchanged**. Mazloomzadeh et al. (9,428 agent PRs in 489 Python repos) find infrastructure-like topics (Actions workflows, CI and build, dependencies, licence, typos, docs) at 80% or more and LLM integration, model evaluation and templates at 60% or less. Together they give the best available prior for "which tickets finish to merge".

## Detailed notes
**Pinna et al. (MSR '26).**
- Sample: AIDev-pop, filtered to MIT/Apache repos and PRs with at least one review or comment by someone other than the creator: 7,156 closed PRs. Acceptance per agent: Codex 77.9%, Cursor 74.5%, Claude Code 71.9% (139 PRs), Copilot 68.0%, Devin 61.6%; overall 69.3%. Weekly time series of 11–32 weeks per agent.
- By task type (mean of weekly agent-task observations): chore 84.0%, docs 82.1%, style 78.1%, ci 75.0%, build 72.5%, refactor 71.2%, feat 66.1%, fix 66.0%, test 61.5%, revert 60.0%, perf 55.4%.
- Named per-agent rates: Codex 59.6% (test) to 88.6% (chore), fix 83.0%; Claude Code docs 92.3% (small n), feat 72.6%, test 33.3%; Cursor fix 80.4%, test 77.8% (small n); Devin fix 45.6%, test 64.7%. Largest inter-agent gap: 44.4 points on test tasks.
- No agent best across all task types. Devin is the only agent with a consistent upward trend (+0.77 points/week over 32 weeks).
- Limits: observational; repository clustering not modelled; 100+ star repos only; acceptance is not quality.

**Watanabe et al.**
- Selection: PRs containing "Generated with Claude Code", Feb 24 to Apr 30 2025, repos with 10+ stars; matched human PRs from the same repos and authors. 567 PRs each, 157 repos.
- Acceptance: agent 83.77% (475/567), human 91.01%; significant. Median time to merge 1.23 h vs 1.04 h (not significant).
- What agents were used for (merged sample, multi-label): fix 31.0%, feat 26.8%, refactor 24.9%, docs 22.1%, test 18.8%, build 10.8%. Agents over-index on refactor, docs, tests and build vs humans; 39.9% of agent PRs are multi-purpose vs 12.2% of human PRs.
- Rejections (92): 64.1% closed without any feedback; 12.0% solved by another PR; "too large" 3.3%; quality reasons each around 1%.
- Revisions: 54.9% of merged agent PRs merged without revision (human 58.5%, not significant). Of the 214 revised, revisions were fixes 47.7%, docs 29.0%, refactor 27.1%, style 23.4%: humans add bug fixes and project conventions after the agent.

**Mazloomzadeh et al. (POMACS 2026).**
- AIDev Python repos with 100+ stars, cut-off 2025-11-20: 9,428 agent PRs (7,293 merged, ~77%) in 489 repos, against 220,612 closed PRs. Model-adjusted merge probability (GLMM, repository random intercept): Claude Code 84.3%, Codex 73.5%, Cursor 63.9%, Copilot 59.6%, Devin 43.0%; raw rates differ a lot (Codex raw 90.0%) because of where each agent is used.
- Human PRs in the same repos merge at about 0.84–0.86 per quarter; agent PRs about 0.64–0.68, flat over four quarters.
- 24 task topics (BERTopic, 87% label accuracy). High merge (≥0.80): GitHub Actions workflows, CI and build, asset management, dependencies, hooks, licence, token management, typos, docs. Medium (~0.60–0.80): UI, logging, async, type checking, translation, function implementation, cloud. Low (≤~0.60 in some quarter): LLM integration, model evaluation, JSON templates.
- Example: a maintainer closed a broad Codex PR after five weeks saying the agent "did a decent job, but I had to fix a lot"; a narrow test-configuration Codex PR passing all 14 checks merged in a day.
- Authors' conclusion (from the part read): narrowly scoped, semantically well-defined tasks have higher and more stable merge rates.

## Key quotes
1. "the PR task type is a dominant factor influencing acceptance rates" (Pinna, abstract)
2. "no single agent performs best across all task types" (Pinna, abstract)
3. "Codex did a decent job, but I had to fix a lot" (maintainer quoted by Mazloomzadeh, RQ2 example)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-137 / F-006: docs, CI and build merge most; perf and fixes least | Pinna: chore/docs/style/ci top, perf lowest, fix and test low; Mazloomzadeh: CI/build/deps/docs ≥0.80 | ✅ confirmed by two further studies |
| F-006 auto-merge lane: "dependency updates, docs/tests/format-only, tiny diffs" | Docs, chore, style, CI, dependencies are the high classes; **tests are not**: test PRs merge at 61.5% (Pinna), with a 44-point spread between agents | ⚠️ "tests-only" should not be assumed low-risk for agent PRs |
| S-137: many rejections have no human engagement (38%) | Watanabe: 64.1% of rejected Claude Code PRs closed without feedback | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** a **task-class prior** for routing and for the readiness ladder: chore, docs, style, CI/build and dependency updates finish to merge 75–85% of the time even in strict repos; features and fixes about 65%, tests about 60%, performance about 55%; and roughly half of merged agent PRs still need a human edit. Narrow, well-specified scope predicts success more than which agent is used.
- **(b) Lightest adoption:** label every work item with a conventional-commit class at triage (no new field: a label in the client's tracker) and let the heartbeat break merge rate and edit-after-open by class, per app. Seed F-006's shadow-mode promotion with this order: promote chore/docs/style/CI/dependency classes first; keep feat/fix/test/perf in approve-or-review lanes until the client's own data agrees. Do not put "tests-only" in the default auto-merge list.
- **(c) Values:** serves *autonomy inside bounds* (fixed class labels, not model judgement, set the starting lane) and *protect human attention* (low classes go first, so the scarce review goes to features and fixes). *Borrow proven parts*: conventional-commit labels already exist.
