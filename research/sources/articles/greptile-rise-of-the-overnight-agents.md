# Rise of the Overnight Agents

> **Source record**
> - **ID:** S-081
> - **Author / org:** Daksh Gupta (co-founder, Greptile, an AI code review company)
> - **Type:** article (vendor blog post with original data analysis)
> - **Date:** 2026-05-05
> - **URL:** https://www.greptile.com/blog/rise-of-the-overnight-agents
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (text and data tables; interactive chart rendering not inspected)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
A code-review vendor mines several million PRs from 65,000 organisations to test whether fully autonomous ("overnight", ticket-to-PR) agents ship real code. Detecting end-to-end agent PRs via bot authors, `Co-Authored-By` footers and `codex/` / `cursor/` branch prefixes, it finds their share of merged PRs rose from 0.86% (Feb 2025) to 27.6% (Apr 2026). On four quality measures (revert rate, 7-day churn by another author, severity-ranked review flags, review cycles) agent PRs are roughly comparable to human PRs, but each agent has a distinctive failure profile (e.g. N+1 queries, tenancy/auth checks, config bugs). The author, initially skeptical, concludes that real codebases let autonomous agents ship and the code is "roughly fine", but that review processes built for human PRs were not built for these failure patterns. It is the best available quantitative picture of how much autonomous agent output already flows into human-reviewed repos.

## Detailed notes

**Motivation**
- 2024: mostly hand-written code with autocomplete; 2025: agents editing multiple files; 2026: a step change to end-to-end agents turning tickets into PRs with no human intervention. Anecdote: enthusiasts on polyphasic sleep, agents coding 24/7, waking to hand out the next task. Author was skeptical that real work happens this way.
- Questions: are real companies doing it, are the PRs any good, how do they fail?

**Identifying end-to-end agent PRs**
- Bot authors under 1% of PRs; `Co-Authored-By: (Claude|Devin)` footers on ~20% of March PRs reviewed; 32k `codex/`-prefixed PRs in March; `cursor/` branches for Cursor background agents. Combined signals give a floor estimate.
- Share of merged PRs with evidence of full AI authorship: 0.86% Feb 2025 → 9.73% Nov 2025 → 16.02% Jan 2026 → 24.07% Mar 2026 → 27.60% Apr 2026.

**Quality measures (selected)**
- Reverts per 1k merged PRs (15 Mar–14 Apr 2026): Codex 1.19, Claude 1.80, human 2.72, Cursor BG 3.41, Devin 3.50.
- Same-developer comparison (Apr 2026): AI-assisted PRs ~20% larger by median LOC (171 vs 143). AI slightly worse on 1-file PRs, better on 10+ file PRs by revert rate.
- 7-day churn by a different author: Codex 5.7%, Claude 8.1%, Cursor BG 8.8%, human 10.0%, Devin 13.5%.
- Review flags per 10k merged LOC (P0/P1/P2): all agents except Cursor BG had fewer P0s than humans.
- Review cycles to merge rise with PR size (1.27 for <10 LOC to 3.54 for 1000+); by author all cluster within 0.4 of the human mean (~2.1–2.5).
- Failure-pattern heatmap (agent rate ÷ human rate, keyword-based): Cursor BG over-indexes on N+1 queries, regressions, missing tests; Claude on IDOR/missing tenant checks, stale comments, XSS; Codex on env/config bugs and secrets in logs; Devin mostly at or below human rates.

**Conclusion ("I think I was wrong")**
- Agent PRs do not look noticeably worse on these four methods; real codebases are letting them ship.
- Bugs move rather than disappear, so human review processes need retargeting to agent-specific failure modes.

**Author's stated limitations**
- Adverse selection (humans may hand-write harder tasks); no stored diffs, so no line-survival metric; cross-agent contamination; agents may self-review before opening PRs; "human" PRs may use AI. No time-of-day analysis: "overnight" is a framing, not measured.

## Key quotes
1. "fully end-to-end coding agents, which turned tickets into PRs with no human intervention." (Intro)
2. "So real codebases are letting these things ship code, and the code is roughly fine." (I think I was wrong)
3. "The bugs don't disappear, they just move. Whatever review process you've built for human PRs probably wasn't built for those." (Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Otherwise | Share and quality of fully autonomous agent PRs in real repos | New topic (Q9) |
| Caution | The source is a review-tool vendor; "overnight" is not measured by time of day | ⚠️ treat as directional |

## Relevance to our framework
- **Autonomous dev:** evidence that ticket-to-PR agents are already a quarter of merged PRs in this vendor's sample and pass human review at similar rates, so a governed autonomous queue is realistic.
- **Human hours / review:** reviewers should be primed per agent with that agent's known failure profile (e.g. tenancy checks, N+1, config); the factory can attach an "agent risk checklist" to each PR.
- **Observability:** the detection signals (author, co-author footers, branch prefixes) suggest the factory should **label agent provenance explicitly** on every PR, so quality can be tracked per agent, per task type and per queue.
