# Embracing the parallel coding agent lifestyle

> **Source record**
> - **ID:** S-562
> - **Author / org:** Simon Willison (simonwillison.net)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2025-10-05
> - **URL:** https://simonwillison.net/2025/Oct/5/parallel-coding-agents/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
Willison started out skeptical of running several coding agents at once, because AI output has to be reviewed and review speed is the natural bottleneck. Over a few weeks he nevertheless adopted parallel agents, but only for work that adds little cognitive load to his one main task: research and proof-of-concept questions, small low-stakes maintenance, and work he has fully specified himself. He keeps **one significant change at a time** under his own review and lets the rest run around it. It is the clearest first-hand statement of a "one primary, several cheap secondaries" limit, from a widely read practitioner.

## Detailed notes
**Starting position.** Engineers he talks to run several Claude Code or Codex CLI instances at once, in the same repo or in separate checkouts or worktrees. His worry: if one LLM already out-produces his review speed, more agents only leave him further behind.

**What changed.** He can still review and land only one significant change at a time, but a growing number of tasks can be fired off in parallel without much cognitive overhead on that primary work. Three categories:
1. **Research for proofs of concept.** Questions answered without changing the project you keep: do these new libraries work together; agents can clone a too-new dependency and read its source. "How does that work again?" questions about your own system (where signed cookies are set, how subprocesses are used, which API parts are undocumented). He keeps these explanations as reusable context for later prompts.
2. **Small maintenance tasks.** Low-stakes edits you do intend to keep, such as fixing a deprecation warning the test suite prints. Spotting these is a knack learned by trying.
3. **Carefully specified, directed work.** Reviewing code that arrives "out of nowhere" is expensive because you must first reconstruct its goal and judge the approach. Code built from your own detailed specification is much cheaper to review.

**Tools and isolation (as of Oct 2025).** Daily drivers: Claude Code, Codex CLI, and Codex Cloud for asynchronous tasks, often started from his phone; experimenting with Copilot coding agent and Jules. Several terminal windows, each an agent in a different directory, in "YOLO mode" only where he is confident untrusted instructions cannot enter the context. Not yet in Docker containers (he says he should be). No git worktrees: for isolation he makes a fresh checkout, often in `/tmp`. Riskier tasks go to an asynchronous cloud agent so the worst case is leaked (mostly open-source) code.

**Recommended patterns from others.** Jesse Vincent's workflow (an architect agent iterates on a plan, fresh instances implement it); Josh Bleecher Snyder's "send out a scout": give an agent a hard task with no intention of landing it, just to learn which files it touches and where the difficulty lies; Steinberger's "Just Talk To It" (S-061).

## Key quotes
- "the natural bottleneck on all of this is how fast I can review the results" (opening)
- "I can only focus on reviewing and landing one significant change at a time" (opening)
- "Code that started from your own specification is a lot less effort to review." (directed work)
- "I haven’t adopted git worktrees yet" (tools)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: human review capacity, not agent capacity, is the binding constraint | Review speed is "the natural bottleneck"; parallelism works only for tasks that do not compete with the one change he is landing | ✅ confirmed (individual level) |

## Relevance to our framework
Builds on S-061 (Steinberger) and F-003 lane C (human hours).
- **(a) Pattern:** *one primary change per person, plus cheap secondaries.* Parallel sessions are fine for research, scouts and small maintenance, but each person reviews and lands one significant change at a time; specified work is cheaper to review than surprise work.
- **(b) Lightest adoption:** in lane C, `factory start` already opens one item in one worktree. Add no new limit object: let a person run any number of *research/scout* sessions (no PR, nothing to review), but count only `session` pull requests against the person's own review budget, the same `maxOpenPRs` idea F-003 applies to autonomous lanes. A "scout" is simply a session whose item is marked "no PR expected".
- **(c) Values:** serves *protect human attention* (8) and *thin by default* (1: no new kind). Strains nothing; the cost is a per-person count, which the tracker already has.
