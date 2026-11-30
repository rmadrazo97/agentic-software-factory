# AI Coding Agents on GitHub: Repository Popularity as a Hidden Confounder in the Acceptance of 2.4 Million Agent-Authored Pull Requests (+ AIDev dataset papers: "The Rise of AI Teammates in Software Engineering (SE) 3.0" and "AIDev: Studying AI Coding Agents on GitHub")

> **Source record**
> - **ID:** S-537
> - **Author / org:** Perseus Bhavnagri (Wilson College, University of Mumbai). Dataset papers: Hao Li, Haoxiang Zhang, Ahmed E. Hassan (Queen's University)
> - **Type:** paper (journal article, IJRASET Vol. 14 Issue IX; plus two arXiv preprints)
> - **Date:** September 2026 (Bhavnagri); 2025-07-20 (AIDev v1, arXiv 2507.15003); 2026-02-09 (AIDev, arXiv 2602.09185)
> - **URL:** https://doi.org/10.22214/ijraset.2026.84804 (PDF read via https://www.ijraset.com/best-journal/ai-coding-agents-on-github-repository-popularity-as-a-hidden-confounder-in-the-acceptance-of-2-million-agentauthored-pull-requests) · https://arxiv.org/html/2507.15003v1 · https://arxiv.org/abs/2602.09185
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Bhavnagri PDF text read in full except figures (Fig. 1 per-agent curves read through text only); AIDev v1 read through an extraction of the HTML (Tables 4–5 and text); AIDev v2 abstract page only
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (copyrighted; arXiv papers under the arXiv non-exclusive licence)

## Summary
Bhavnagri re-analyses the public AIDev snapshot (2,743,854 agent PRs from six agents across 326,798 repositories, Dec 2024 to Oct 2025) and shows that the merge rate of agent PRs depends strongly on where they are sent: **91.58% in repositories with no stars, 60.05% in repositories with 1,000+ stars**. The gradient holds inside every agent (a drop of 20 to 28 points), and holding the repository fixed reverses two of fifteen agent-vs-agent comparisons. In unstarred repositories the median time from open to decision is **51 seconds**; even in the 100+ star subset, **75.8% of agent PRs carry no recorded human review**. The AIDev papers that the field rests on report agent PRs trailing human PRs by 15 to 40 points in 500+ star repositories, most on features and fixes. For Q13 the lesson is that public "merge rate" on small codebases mostly measures an owner merging their own agent's work, not quality.

## Detailed notes
**Dataset context (Li, Zhang, Hassan).**
- AIDev v1 (cut-off 2025-06-22): 456,535 agent PRs, 61,453 repos, 47,303 developers; Codex 411,621 PRs, Devin 24,893, Copilot 16,531, Cursor 1,981, Claude Code 1,509.
- AIDev-pop (repos with more than 500 stars): 7,122 agent PRs in 856 repos, compared with ~6,600 human PRs from the same kind of repos. Acceptance (Table 5): human 76.8%; Codex 65.3%, Claude Code 52.5%, Cursor 51.4%, Devin 48.9%, Copilot 38.2% (text gives slightly different figures for the top three). Gap largest on feat, fix and perf; on docs agents beat humans (Codex 88.6%, Claude Code 85.7% vs human 76.5%).
- Agent PRs are reviewed much faster: median time to merge for accepted Codex PRs 0.3 h vs human 3.9 h; the authors question review depth.
- AIDev v2 (arXiv 2602.09185): 932,791 agent PRs, 116,211 repos, 72,189 developers; the curated subset is 33,596 PRs in 2,807 repos with more than 100 stars (the subset used by S-137 and most later studies).

**Bhavnagri: method.** Six agents (Codex, Copilot, Cursor, Google Jules, Devin, Claude Code). Merge outcome of 2,451,452 decided PRs; 292,402 still open excluded. Star count in five bands. Pre-registered hypotheses (some withdrawn or untestable, recorded in an amendment log). Mantel-Haenszel estimator to hold the repository fixed.

**Results.**
- By agent (full snapshot): Codex 93.20%, Jules 88.74%, Claude Code 87.84%, Cursor 80.39%, Copilot 77.63%, Devin 69.74%; all 90.15%. Codex is about three quarters of all agent PRs.
- By star band (merge rate, decided PRs): 0 stars 91.58% (1,830,803 PRs); 1–9 88.35%; 10–99 81.00%; 100–999 80.52%; 1,000+ 60.05% (22,198 PRs).
- 100+ stars vs rest: 73.67% vs 90.63% (16.96 points; OR 0.289). The 100+ star slice is 2.7% of decided PRs; every repo in AIDev's enriched subset has at least 100 stars (median 558).
- Within agents, drop from 0 stars to 1,000+: Codex 21.8, Copilot 23.5, Cursor 27.6, Devin 20.3, Claude Code 20.5 points.
- Agents go to different places: Devin sends 15.60% of its PRs to 100+ star repos, Jules 0.95%. Pooled rankings therefore partly grade the repositories; under repository-fixed estimation, two of fifteen pairwise comparisons reverse and one loses over half its effect.
- Time to decision: median 51 seconds in unstarred repos vs 5.4 hours in the most popular; 63 seconds vs 28 minutes at the 100-star threshold.
- Review: only the enriched subset has review records. There, 31.0% of PRs have any review record, 24.2% one by a human; 75.8% have no recorded human review. Cited prior work (Yoshioka et al.): 77.51% of merged agent PRs were merged by the account that opened them, vs 57.63% for human PRs.
- Forks merge less (85.05% vs 90.46%); language matters little (80.89% Ruby to 92.79% HTML).

**Discussion and limits (author's).** A merge decided in under a minute is "a weak signal of quality"; figures near 90% and near 60% can both be right for the same agent. Star count is a proxy for a bundle (number of maintainers, CI, contribution guidelines, review requirements), not a mechanism. Task type is not controlled. Merging is not quality. Agents that commit under a person's account are invisible. Snapshot of 2026-09-01. Note: IJRASET is a low-selectivity journal; the numbers are internally consistent and match the AIDev papers' scale, but the paper is single-author and not peer reviewed at a major venue.

## Key quotes
1. "the merge rate falls from 91.58 percent in repositories with no stars to 60.05 percent in repositories with a thousand or more." (Abstract)
2. "In a repository where the median decision takes under a minute, a merge is a weak signal of quality, because almost no assessment can have taken place." (§VIII)
3. "A team's own repository, with its own review conventions, is the relevant context, and no pooled public figure substitutes for it." (§VIII)
4. "Autonomous Coding Agents lag human in PR acceptance rates by a large margin, especially on complex tasks such as feature development and bug fixing." (Li et al., AIDev v1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-137: 71.48% of agent PRs merged (AIDev-pop, 100+ stars) | Consistent: the 100+ star slice merges 73.67% in the newer snapshot; but that slice is 2.7% of agent PRs and unusually strict | ✅ confirmed, with a scope warning |
| Delivery heartbeat #5 "Merge rate" (S-435) | Merge rate is a joint property of agent and repository; comparable only within one repo over time | ✅ consistent with our per-app, own-baseline design |
| F-003: review capacity caps throughput | In most repos review barely happens (51 s median decision; 75.8% no human review even in 100+ star repos) | ⚠️ different angle: small repos "solve" capacity by not reviewing |

## Relevance to our framework
- **(a) Pattern:** judge agent success only **within the client's own repo and against its own baseline**, never against public merge rates. On a small codebase where the owner merges in seconds, merge rate is close to meaningless; the useful outcomes are reverts, reopened items and changes merged *after* a review.
- **(b) Lightest adoption:** no new surface. Delivery's heartbeat already computes merge rate per app with a baseline; add one footnote rule to value/delivery: "merge rate is never quoted as a quality claim and never compared with public figures". For Q13, quote the public range as 60% (strict repos) to 92% (owner-merged repos), and say a Solo client will look like the 92% case.
- **(c) Values:** serves *protect human attention* (merge rate without review is not evidence, so the brief must carry run evidence) and *the client owns it* (their repo is the measure). Strains *autonomy inside bounds* if a Solo client treats self-merge as approval: our rule that the prompter is never the only approver (F-003) is what stops the 51-second merge.
