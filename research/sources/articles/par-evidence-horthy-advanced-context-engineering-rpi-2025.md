# Getting AI to Work in Complex Codebases ("Advanced Context Engineering for Coding Agents", ACE-FCA)

> **Source record**
> - **ID:** S-567
> - **Author / org:** Dex Horthy (HumanLayer)
> - **Type:** article (folder: `articles/`)
> - **Date:** late August 2025 (not stated in the file; based on a talk given at Y Combinator on 2025-08-20 and screenshots dated 2025-08-29)
> - **URL:** https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/ace-fca.md (read from a shallow clone of the repository)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (embedded images and videos not viewed)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted; the repository has no licence file)

## Summary
Horthy describes how his three-person team got coding agents to work in large brownfield codebases by designing the whole workflow around context management ("frequent intentional compaction"): **research, plan, implement**, each step producing a compact markdown artifact, with context utilization kept around 40 to 60%. The core argument for supervising many agents is about *where* human attention goes: a bad line of research or plan produces hundreds or thousands of bad lines of code, so humans review research and plans rather than 2,000-line diffs. The motivating failure was a teammate producing 2,000-line Go PRs every few days that nobody could review, which cost the team "mental alignment". Specs, plans and research became the team's source of truth and its way to stay aligned. Only the implement step runs in a git worktree.

## Detailed notes
**Problem.** A Stanford study he cites found AI tools cause rework and help less in brownfield and complex work; founders describe "too much slop", "tech debt factory".

**Motivating story.** A very productive AI coder dropped 2,000-line Go PRs every few days in race-prone systems code. Reading them was unsustainable. The team moved to spec-driven development over about 8 weeks; uncomfortable, but afterwards he shipped 6 PRs in one day and rarely edited non-markdown files by hand. He still reads tests carefully.

**Context engineering.** An agent turn is a stateless function of its context window. Optimize context for correctness, completeness, size and trajectory; the worst things are, in order, incorrect information, missing information, too much noise. Intentional compaction: write progress to a markdown file and restart with a fresh context. Subagents are for context control (search and summarize in a fresh window), not role play. Quotes Geoff Huntley's Ralph loop (an agent in a `while` loop over one prompt) as a response to the same constraint.

**Research, plan, implement.**
- *Research:* understand the code, relevant files and information flow; read and, if wrong, throw away and redo with more steering.
- *Plan:* exact steps, files and how to edit them, explicit testing/verification per phase.
- *Implement:* phase by phase; for complex work compact status back into the plan after each verified phase. "this is the only step that needs to be done in a worktree. We tend to do everything else on main."
- Example: a bug fix in BAML (300k LOC Rust), PR approved by the maintainer next morning; he ran two plans (with and without research) in parallel overnight and the research-based one was merged; a later 7-hour pairing session (3 h research/plan, 4 h implementation) produced 35k LOC for cancellation and WASM support, which the team estimated at 3 to 5 senior-engineer days each. A failed attempt (removing Hadoop from parquet-java) shows research must go deep enough and an expert in the codebase helps.

**Human leverage and code review.** "You have to engage with your task when you're doing this or it WILL NOT WORK." Reviewing research and plans gives more leverage than reviewing code. Code review's main purpose is mental alignment; a guaranteed side effect of everyone shipping more is that more of the codebase is unfamiliar to each engineer, so a team needs a process that keeps people on the same page and lets them learn unfamiliar parts fast; for them that is specs, plans and research.

**Numbers.** Team of three averaging about $12k per month on Opus; an intern shipped 2 PRs on day one and 10 on day eight.

## Key quotes
- "a bad line of a **plan** could lead to hundreds of bad lines of code." (On Human Leverage)
- "I can't read 2000 lines of golang daily. But I *can* read 200 lines of a well-written implementation plan." (What is code review for?)
- "this is the only step that needs to be done in a worktree. We tend to do everything else on main." (Implement)
- "You have to engage with your task when you're doing this or it WILL NOT WORK." (This is not Magic)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-002 / S-078: Horthy says spend human attention on hard-to-reverse decisions and plans | Same argument made in detail: review research and plans, not code; engage deeply or it fails | ✅ confirmed |

## Relevance to our framework
Builds on S-002 and S-078 (same author); this is the workflow document behind them.
- **(a) Pattern:** *review the plan, not the diff*: each item passes through research and plan artifacts a human approves before implementation; implementation is the only worktree step; the plan file doubles as the compaction and hand-off record between sessions (and between attended and unattended runs).
- **(b) Lightest adoption:** the factory already has an accepted *brief*; add an optional `plan` artifact in the item's branch (markdown, committed) that a person approves before an unattended run or a parallel session starts implementing. Hand-off between attended and unattended is then "the plan file plus the branch", which every agent can read; no new state store.
- **(c) Values:** serves *protect human attention* (8: humans review 200 lines of plan, not 2,000 of code), *borrow proven parts* (4: markdown in git) and *the client owns it* (9: plans live in the client's repo). Requiring a plan for every item would strain *thin by default* (1), so make it a skill default for items above a size tier, not a gate.
