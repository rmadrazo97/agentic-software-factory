# Embracing the parallel coding agent lifestyle

> **Source record**
> - **ID:** S-599
> - **Author / org:** Simon Willison (simonwillison.net)
> - **Type:** article (blog post)
> - **Date:** 2025-10-05
> - **URL:** https://simonwillison.net/2025/Oct/5/parallel-coding-agents/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read through a summarising fetcher that returned section-by-section notes and short quotes; the raw text was not read directly.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
A respected practitioner explains how he moved from scepticism to running several coding agents at once. His starting objection is the one this agenda turns on: **review is the bottleneck**, so more agents could just mean falling further behind. What made parallelism work for him was choosing tasks that add little review load — research proofs of concept, "how does this work?" explanations of existing code, small maintenance chores — and, for real work, **writing the specification himself**, because code built from your own spec is much cheaper to review. His setup is deliberately low-tech: several terminal windows, each agent in a different directory, fresh checkouts in `/tmp` rather than git worktrees, local agents in YOLO mode only where untrusted instructions cannot reach the context, and cloud agents (mostly Codex Cloud) for riskier tasks so the worst case is source leakage. The post gives no quantitative data.

## Detailed notes
- **Introduction.** Colleagues ran multiple Claude Code or Codex CLI instances in one repo, separate checkouts or worktrees. His worry: he can review and land only one significant change at a time.
- **Research for proofs of concept.** Agents test whether libraries fit together (example: Yjs with a Python backend) and can read source of libraries newer than their training data; output is an answer, not code to keep.
- **"How does that work again?"** Reasoning models explain part of a system in a minute or two using grep-like tools; he saves those explanations as reusable context.
- **Small maintenance tasks.** Low-stakes chores such as fixing deprecation warnings from the test suite; a feel for what to delegate comes from trying.
- **Carefully specified and directed actual work.** Reviewing code you didn't specify means first reconstructing its goals and fit; code from your own spec is far less effort to verify. Links his earlier post on giving exact instructions.
- **Current setup.** Claude Code (Sonnet 4.5), Codex CLI (GPT-5-Codex), Codex Cloud for async tasks often started from his phone; experimenting with GitHub Copilot coding agent, Google Jules and VS Code agent mode in Codespaces. Isolation: separate terminal windows and directories; no worktrees; a fresh checkout in `/tmp` when two agents need the same repo. YOLO mode locally only for tasks where malicious instructions cannot sneak in; would like Docker containers for local agents; cloud agents for riskier work because the blast radius is source-code leakage (mostly open-source work for him).
- **Recommended reading.** Jesse Vincent's architect-agent-then-fresh-implementers workflow; Josh Bleecher Snyder's "send out a scout" (run a hard task you don't intend to land, to learn which files and approaches matter); Peter Steinberger's Codex CLI process.

## Key quotes
1. "I can only focus on reviewing and landing one significant change at a time" (Introduction, as returned by the fetcher)
2. "Code that started from your own specification is a lot less effort to review." (Carefully specified and directed actual work, as returned)
3. "for tasks where I'm confident malicious instructions can't sneak into the context." (How I'm using these tools today, as returned)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: review capacity caps throughput | A senior practitioner names review as the bottleneck and chooses low-review tasks to parallelise | ✅ consistent (qualitative) |
| Brief: git worktrees as the standard isolation | He uses separate checkouts in `/tmp`, not worktrees | ⚠️ worktrees are common, not universal |

## Relevance to our framework
- **(a) Pattern:** *parallelise by review cost*, not by agent count: research, explanations and chores in parallel; real changes only from a human-written spec; risky work in a cloud sandbox where the blast radius is bounded.
- **(b) Lightest adoption:** encode it in the item kinds the factory already has: research/spike items produce a report (no PR, no review load), chores go to the autonomous lanes under `maxOpenPRs`, and lane C real work starts from the item's spec so review checks against it. The "scout" run (throwaway attempt to learn the shape) is a cheap optional step before a spec.
- **(c) Values:** directly supports *protect human attention*; his YOLO-only-without-untrusted-input rule is a manual form of *safe by structure*, which the factory enforces with sandboxes instead of judgement.
