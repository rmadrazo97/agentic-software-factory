# Code Researcher: Deep Research Agent for Large Systems Code and Commit History

> **Source record**
> - **ID:** S-251
> - **Author / org:** Ramneet Singh, Sathvik Joel, Abhav Mehrotra, Nalin Wadhwa, Ramakrishna Bairi, Aditya Kanade, Nagarajan Natarajan (Microsoft Research)
> - **Type:** paper (arXiv preprint 2506.11060, v2) (folder: `papers/`)
> - **Date:** v1 May/June 2025; v2 dated 20 May 2026 (read)
> - **URL:** https://arxiv.org/abs/2506.11060 (PDF v2 read); listing: https://www.microsoft.com/en-us/research/publication/code-researcher-deep-research-agent-for-large-systems-code-and-commit-history/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full paper read as extracted text (v2). Note: secondary sites quote v1 numbers (58% vs. 37.5%) that differ from v2; this record uses v2 only
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (arXiv preprint; no open licence stated for the text)

## Summary
Code Researcher is a "deep research" coding agent for very large systems codebases (the Linux kernel) that, before writing a patch, gathers context from both the code **and the commit history**. Besides code search and symbol lookup, it has a `search_commits(regex)` action that runs `git log -G` (diffs) and `git log --grep` (messages) and returns the most relevant past commits. On kBenchSyz (Linux kernel crashes) it resolves 48% of crashes with GPT-4o versus 31.5% for SWE-agent and 31% for Agentless. Removing the commit-search action drops the crash-resolution rate from 48% to 38% on the bugs it had solved, and in one case the agent found the very commit that introduced the bug. It is evidence that **history is useful agent context**, not just analytics.

## Detailed notes

### Problem
- Systems code is huge, has global interactions and a rich history; changes need research across many files and past commits before editing. Existing agents explore narrowly.

### Design: three phases
- **Analysis:** multi-step reasoning with actions `search_definition(sym)`, `search_code(regex)` (implemented with `git grep -E`), `search_commits(regex)`, and a "done" action. Reasoning strategies: chase control and data flow, look for patterns and anti-patterns across the codebase (e.g. whether other code null-checks a pointer), and **causal analysis over historical commits**: how the code evolved and how that relates to the crash. Context gathered goes into a memory.
- **Synthesis:** filters the memory down to relevant context (it often holds much irrelevant material in big codebases) and writes the patch.
- **Validation:** external tools rebuild and rerun the crash reproducer.

### How commit search works
- `search_commits(regex)` uses `git log -E -G` over diffs and `git log -E --grep` over messages; each result is a commit message plus patch, truncated to 100 lines; at most 5 results per action.
- To keep it fast on the kernel, searches are scoped progressively: files of symbols already in memory, then files in the crash report, then the bug's subsystems, then the whole repo, with a 60-second timeout.
- A worked example shows the agent searching commits for function names, finding a past fix for a related use-after-free, and using it to reason about the current bug.

### Results
- kBenchSyz (Linux kernel crashes): crash-resolution rate 48% (GPT-4o) vs. 31.5% SWE-agent and 31% Agentless; 54% with 10 sampled trajectories; 67% with Gemini 2.5 Flash. A second experiment on an open-source multimedia project shows the approach generalises.
- **Ablation (96 bugs Code Researcher resolved, GPT-4o, Pass@5, 15 calls):** without `search_commits`, crash-resolution rate falls from 48% to 38% and average recall of the ground-truth buggy files falls from 0.51 to 0.33.
- Context breadth: about 10 unique files explored per trajectory vs. 1.33 for SWE-agent. Overlap (judged by an LLM) between gathered context and the context developers named in the fix commit message: 63.7% for Code Researcher vs. 54.18% for SWE-agent.

## Key quotes
1. "making changes to a systems codebase requires researching about many pieces of context, derived from the large codebase and its massive commit history, before making changes." (Abstract)
2. "Because of continuous development, it is likely that a new bug has some past commits that can prove helpful in understanding or solving it." (§3, Causal analysis over historical commits)
3. "removing the search_commits action leads to a 10% drop in the crash resolution rate" (§5.4)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding doc treats history analysis as a one-time onboarding report feeding policy and skills | This paper shows a second, run-time use: agents querying history per task improves fix rates on a large codebase | ⚠️ our design misses run-time history search as agent context |
| Aider repo map / Serena / SCIP are the code-intelligence layers (S-243 to S-245) | None of those layers indexes history; Code Researcher adds commit search as a separate context source | ✅ complements, new layer |

## Relevance to our framework
- **(a) onboarding / (b) apps as code / (c) shared context / (d) stack-agnostic, in brief:** (a) onboarding should verify that history is available at sufficient depth per app and index it for search; (b) each `apps` entry's `repo` is also its history source, nothing more to declare; (c) one history tool across all app repos; (d) git only.
- **Two uses of history, not one:** (1) onboarding analytics (S-247 to S-250) that produce facts and policy suggestions, and (2) **run-time history tools** that every agent can call per task: search commits by diff and message, show the last commits and authors for a file, show the commit that introduced a line (blame). The second is cheap (plain git) and should be in the core tool set.
- **Context sharing across apps:** the same tool over every repo in a multi-app factory lets an agent ask "when did the API last change this field, and what did the clients do then?", a history view of the contracts between apps.
- **Skills:** the bug-fix and incident skills (autonomous maintenance lane, F-003) should start with a history step: find the fix's neighbours and the likely introducing commit before editing; the planning skill should look at how similar changes were made before (which files changed together, which tests were updated), which is how "continue good practices" becomes concrete per task.
- **Large codebases:** progressive scoping of history search (symbols in memory, then files, then subsystem, then repo) with result caps and timeouts is a reusable pattern for our `.factory/` runners' tool limits.
- **Stack-agnostic:** git-only; no parser or index required.
- **Fit with `.factory/`:** a `core:git-history` tool/skill in the core pack (search commits, file history, blame), allowed by default in `ceilings.tools`; it is read-only, so it needs no extra guardrail. Prefer clones with enough history depth for agents (shallow clones would silently remove this context), which is a runner setting to document.
