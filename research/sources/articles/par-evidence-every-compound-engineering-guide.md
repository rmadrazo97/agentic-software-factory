# Compound Engineering: The AI-native engineering philosophy (Every guide)

> **Source record**
> - **ID:** S-568
> - **Author / org:** Kieran Klaassen (Every; general manager of Cora), with the plugin co-maintained by Trevin Chow
> - **Type:** article (folder: `articles/`)
> - **Date:** unknown (guide page; the related article "Compound Engineering: How Every Codes With Agents", which serves the same text, carries datePublished 2025-12-11)
> - **URL:** https://every.to/guides/compound-engineering (also served at https://every.to/chain-of-thought/compound-engineering-how-every-codes-with-agents)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
Every runs five products with mostly single-person engineering teams using a four-step loop: **plan, work, review, compound**, where "compound" turns each cycle's lessons into rules, review agents and docs so the next cycle is easier. Planning and review should take 80% of an engineer's time. The guide lays out a five-stage ladder from manual coding to "parallel cloud execution", in which the person queues work, three agents build three features at once, and the person reviews PRs as they land; the key transition is stage 3, "plan-first, PR-only review". It is the strongest advocate source for parallelism ("the new bottleneck is compute"), and it is candid that parallel agents doing similar things confuse each other and that some work is inherently serial.

## Detailed notes
**Loop.** Plan (understand requirement, research codebase and external docs, design, validate); Work (isolate with git worktrees or branches, implement, verify); Review (multiple specialized reviewer agents in parallel, resolve findings, capture learnings); Compound (write lessons back into CLAUDE.md, agents and docs). Plan + review = 80% of time; work + compound = 20%. More broadly, 50% of engineering time should go to improving the system, not features.

**Plugin commands (as described).** `/workflows:plan` spawns three parallel research agents; an option spawns 40+; `/workflows:work` creates a worktree and runs phased execution with clear entry and exit criteria; `/workflows:review` spawns 14+ specialized reviewers (security, performance, data integrity, architecture, simplicity, framework-specific) merged into one prioritized list; findings can be triaged one by one by a human (approve, skip, customize) before fixes run in parallel in isolation, with the human reviewing the generated fixes at the end; a full pipeline command pauses for plan approval, then runs autonomously with 50+ agents.

**Beliefs.** "Taste belongs in systems, not in review"; "Build safety nets, not review processes"; if you do not trust the output, add a system (e.g. a review agent) rather than reviewing everything by hand; plans are the new code; environmental parity between human and AI developers.

**Five stages.** 0 manual; 1 chat-based; 2 agentic tools with line-by-line approval (most developers plateau here); 3 plan-first, PR-only review (the key transition: plan together, step away, review the PR); 4 idea to PR on one machine, one at a time; 5 parallel cloud execution on multiple devices: three agents, three features, review PRs as they finish; agents may monitor feedback and propose fixes. Advice for 4 to 5: move execution to the cloud, run parallel streams, build a queue agents pull from, and document which tasks parallelize well, because multiple agents doing similar things confuse each other and some work is inherently serial.

**Three questions** to ask before approving any AI output without a review system: the hardest decision it made; which alternatives it rejected and why; what it is least confident about. (A cheap "summary for review" format.)

## Key quotes
- "The plan and review steps should comprise 80 percent of an engineer's time" (The main loop)
- "You used to be the bottleneck because human attention only allows one task at a time. The new bottleneck is compute" (Parallelization is your friend)
- "If you aren't careful, multiple agents can go do similar things, which can confuse them and make it hard to work." (4 → 5)
- "Taste belongs in systems, not in review." (Core principles)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: review capacity is the binding constraint | Every claims compute is the new bottleneck, but spends 80% of time on plan and review and pushes review into agents | ⚠️ differs in framing; consistent in practice (human time goes to plan and review) |

## Relevance to our framework
- **(a) Pattern:** *plan-first, PR-only review* as the threshold for parallel work; *compound step* (every review finding becomes a rule, agent or doc); a *queue agents pull from*; and an explicit note of which tasks parallelize and which are serial.
- **(b) Lightest adoption:** the compound step maps onto our existing "skills and `.factory/` change by human-merged PR" path; add one line to the lane C session wrap-up skill: "propose a rule or skill change if review found a repeatable mistake". The work queue is our tracker; a `parallel-safe` / `serial` label on items (set at triage) is the lightest record of what can run concurrently.
- **(c) Values:** serves *protect human attention* (8) and *borrow proven parts* (4). "Build safety nets, not review processes" agrees with *safe by structure* (5) but its stage 5 (agents proposing work proactively, 50+ agent pipelines) strains *thin by default* (1) and *autonomy inside bounds* (6); we would keep human-merged widening.
