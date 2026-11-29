# Where Do AI Coding Agents Fail? An Empirical Study of Failed Agentic Pull Requests in GitHub

> **Source record**
> - **ID:** S-137
> - **Author / org:** Ramtin Ehsani, Sakshi Pathak, Shriya Rawal, Abdullah Al Mujahid, Mia Mohammad Imran, Preetha Chatterjee (Drexel University; Missouri University of Science and Technology)
> - **Type:** paper (arXiv preprint)
> - **Date:** 2026-01-21 (v1)
> - **URL:** https://arxiv.org/abs/2601.15195 (HTML v1 read: https://arxiv.org/html/2601.15195v1)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (figures read through captions and text; replication package not opened)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (paper licensed CC BY 4.0)

## Summary
A study of 33,596 agent-authored PRs from five coding agents (OpenAI Codex, Copilot, Devin, Cursor, Claude Code) in GitHub projects with 100+ stars, from the AIDev-pop dataset. 71.48% were merged, ranging from 82.59% (Codex) to 43.04% (Copilot). It measures what separates merged from unmerged agent PRs: **task type** (docs, CI and build merge most; performance and bug fixes least), **size** (unmerged PRs are larger and touch more files), and **CI failures** (each additional failed check cuts merge odds by about 15%). A hand-coded sample of 600 rejected PRs gives a taxonomy: the largest cause is **reviewer abandonment** (38%: no meaningful human engagement), then duplicates (23%), CI/test failures (17%), unwanted features, and incorrect or incomplete code. For a factory this is base-rate evidence on which agent changes humans accept, and a reminder that many "rejections" are caused by human attention and coordination, not by code quality.

## Detailed notes
**Data and method.** AIDev-pop subset (Li et al., 2025): 33,596 PRs. Per agent: Codex 21,799; Copilot 4,970; Devin 4,827; Cursor 1,541; Claude Code 459. Eleven task labels (conventional-commit style). Measures: LOC changed, files changed, failed CI check-runs on the last commit, review comments, review revisions. Because the sample is large, they use Cliff's delta effect sizes plus kernel density plots, and a logistic regression for merge outcome. Qualitative RQ2: 600 rejected PRs stratified by agent; open coding by two annotators; Cohen's kappa 0.55 after round one, 0.91 after refinement; 38 PRs were no longer accessible, leaving 562.

**RQ1 results.**
- Merge rates: overall 71.48%; Codex 82.59%, Cursor 65.22%, Claude Code 59.04%, Devin 53.76%, Copilot 43.04%.
- By task across agents: documentation 84%, CI 79%, build 74% highest; performance 55% and fix 64% lowest.
- Size: unmerged PRs skew larger (Cliff's delta 0.17 for LOC, 0.10 for files: small effects).
- CI: unmerged PRs have a heavy tail of failed checks; merged cluster near zero (delta 0.24, moderate). Logistic regression: each extra failed CI check lowers merge odds by ~15% (odds ratio 85%); LOC and file counts significant but small per unit; review comments and revisions not significant.

**RQ2 rejection taxonomy (562 coded PRs; percentages as reported, of 600).**
- *Reviewer level:* abandoned / not reviewed, 228 (38%): closed with no meaningful human interaction, only bots if anything.
- *Pull-request level:* 188 (31%): duplicate PR 142 (23%); unwanted feature 24 (4%), including "would really prefer smaller granular PRs"; non-functional PR 13; wrong task description 7; wrong branch 2.
- *Code level:* 133 (22%): CI/test failure 99 (17%); incorrect implementation 19; incomplete implementation 15.
- *Agentic level:* 13 (2%): misalignment with reviewer instructions 9; license/CLA issues 4.

**Conclusions.** Failures stem from misalignment with repository workflows (CI), developer expectations (unwanted features) and coordination (abandonment, duplicates). Maintainers want small, focused, single-purpose PRs. Recommended agent improvements: detect existing or ongoing work, follow contribution norms, decompose into localized changes, and validate against CI **before** opening a PR.

**Limits (from the paper's framing and data).** Open-source GitHub only; merge is used as the acceptance label, so "not merged" mixes quality rejections with abandonment; agent samples are very unequal (Claude Code n=459).

## Key quotes
1. "tasks related to documentation, CI, and build update achieve the highest merge success, whereas performance and bug-fix tasks perform the worst." (Abstract)
2. "each additional failed CI check decreases the odds of a merge by about 15%." (§3, RQ1)
3. "a substantial fraction of agentic PRs fail before entering active review." (§3, RQ2)
4. "This is a LOT to review, would really prefer smaller granular PRs" (maintainer comment quoted in §3, RQ2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: 27.67% of open agent PRs conflict with their base, more for large PRs (S-084, same AIDev dataset) | Not measured here; this paper finds unmerged agent PRs are larger and fail CI more, which is consistent with size as a risk factor | ⚠️ different measure, consistent direction |
| F-003: the factory should fix its own conflicts, CI failures and review comments before anything reaches a person (S-076) | Supports it: CI failures are a strong, significant predictor of non-merge, and the authors recommend validating against CI before opening PRs | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** gives **prior risk features** for an agent-PR router before any client history exists: task type (docs/CI/build = low-risk lane; performance and bug fixes = higher scrutiny), diff size and file count, and CI state. A PR with failing CI should never reach a human queue.
- **(b) Learning criteria:** "merged vs. closed" is a noisy label: 38% of rejections had no human engagement at all. When learning from human decisions, the factory must distinguish **explicit rejection** from **abandonment** and **duplicate**, or it will learn the wrong lesson about code quality.
- **(c) Sustainable review:** the biggest single loss is PRs nobody looks at, and the next is duplicates. Our review-budget WIP limit (F-003, I-010), **duplicate detection before opening a PR**, and auto-closing stale agent PRs with a reason would address the top two failure modes directly.
