# AgenticFlict: A Large-Scale Dataset of Merge Conflicts in AI Coding Agent Pull Requests on GitHub

> **Source record**
> - **ID:** S-084
> - **Author / org:** Daniel Ogenrwot and John Businge (University of Nevada, Las Vegas)
> - **Type:** paper (dataset paper, AIware '26, ACM International Conference on AI-Powered Software, July 2026)
> - **Date:** 2026-04-04 (v1); v2 2026-05-12
> - **URL:** https://arxiv.org/abs/2604.03551 (HTML v2: https://arxiv.org/html/2604.03551v2; dataset: https://doi.org/10.5281/zenodo.19396916)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for abstract through Section 4 (methodology, dataset overview, exploratory analysis); 🟡 related work, threats to validity and conclusion skimmed; figures not inspected; dataset not downloaded
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (paper is licensed CC BY 4.0, so fuller quotation would be allowed; notes kept short)

## Summary
The first large dataset of textual merge conflicts in agent-authored PRs. Starting from the AIDev dataset (932,791 agent PRs from five agents), the authors keep 142,652 **open or closed-but-unmerged** PRs, deterministically re-simulate the merge for 107,026 of them, and find that **27.67% conflict** with their base branch, with an average of 4.36 conflicting files, 11.36 conflict regions and ~540 conflicting lines per conflicting PR. Conflict rates differ by agent (about 15% for Copilot up to about 32% for OpenAI Codex) and rise steeply with PR size (about 10% for ~2-line changes, about 30% at ~25 lines, plateauing around 32–33% for medium PRs). For a factory where background agents and humans edit the same repos, it quantifies integration friction and supports small changes and agent-aware integration workflows.

## Detailed notes

**Method**
- Source: AIDev dataset (Li et al., 2025) as of 5 Jan 2026; filtered to open or closed-unmerged agent PRs (142,652 from 59,412 repos). Merged PRs are excluded by design.
- Metadata via the GitHub GraphQL API (35,626 PRs unrecoverable: deleted repos, missing refs), partial clones, then `git merge --no-commit --no-ff <head>` against the base; for closed PRs the base is reconstructed at closure time. Conflict regions parsed from Git markers; stored as hashes plus 5-line previews.
- Prior work cited: merge conflicts account for over 1.1% of agent-PR rejections (Watanabe et al., 2025); example of an agent PR abandoned because the contributor could not resolve a conflict.

**Results**
- Simulated 107,026 (75.03%); 29,609 conflicting vs 75,924 clean: conflict rate 27.67%; 336,380 conflict regions.
- Severity per conflicting PR: mean 4.36 files (median 2), mean 11.36 regions, mean 540.42 conflicting lines; heavy-tailed for all agents.
- By agent (table values): Copilot 15.24% (n=16,954), Cursor 19.75% (7,196), Devin 22.85% (8,241), Claude Code 25.93% (779, wide CI), OpenAI Codex 31.85% (73,856). The running text quotes slightly different percentages for the same agents (e.g. Copilot 15.43%, Codex 32.31%); the ordering is the same.
- By size (churn deciles): ~9.9% conflict at median churn 2 lines, nearly 30% at 25 lines, ~32–33% for 46–185 lines, slightly lower but still high for the largest PRs.
- Takeaways stated by the authors: agents differ in conflict frequency and severity, so integration workflows should be **agent-aware**; integration difficulty grows with change size, so **control change size**.

**Caveats (ours, from the method)**
- Only unmerged PRs are analysed, so 27.67% is a conflict rate among PRs that had not (yet) landed, not among all agent PRs; agent mix is dominated by Codex. Textual conflicts only (no semantic conflicts). Mostly public GitHub repos.

## Key quotes
1. "Our pipeline identifies 29K+ PRs exhibiting merge conflicts, yielding a conflict rate of 27.67%, and extracts 336K+ fine-grained conflict regions across these instances." (Abstract)
2. "AI coding agents differ in both the frequency and severity of merge conflicts, highlighting the need for agent-aware integration workflows and evaluation strategies." (Section 4, key takeaway)
3. "Integration difficulty increases with the size of AI-generated changes, as larger PRs are more prone to merge conflicts." (Section 4, key takeaway)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11: small PRs | Conflict likelihood rises sharply with PR size (≈10% at 2 lines vs ≈30% at 25 lines) | ✅ supports small PRs for integration reasons too |
| Otherwise | Merge-conflict frequency and severity in agent PRs | New topic (Q9) |

## Relevance to our framework
- **Coordination between autonomous runs and human sessions:** roughly one in four unlanded agent PRs conflicts with its base. A 24/7 factory sharing repos with humans needs explicit integration machinery: short-lived branches, a merge queue, automatic rebase/conflict-resolution as a grooming job (S-076 lists merge conflicts among fleet's grooming tasks), and staleness limits for parked agent PRs.
- **Routing:** agent-aware policies (some agents conflict twice as often) and size limits on autonomous changes; dispatch overlapping work to the same lane, or serialise it, to avoid self-inflicted conflicts.
- **Human hours:** conflicts on agent PRs should not land on the reviewer; the factory should resolve or close them before they reach a human queue.
