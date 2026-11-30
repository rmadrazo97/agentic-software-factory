# Claim Plane: Reliability Gains and the Limits of Selective Concurrency for Parallel Coding Agents (a confirmatory study of deterministic pre-write admission)

> **Source record**
> - **ID:** S-574
> - **Author / org:** Maxim Nikolaev (single author)
> - **Type:** paper (folder: `papers/`)
> - **Date:** August 2026 (arXiv identifier 2608.00947; exact day not captured)
> - **URL:** https://arxiv.org/abs/2608.00947
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract and listing metadata only; full paper not read
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
A small controlled experiment on the "locally valid, globally broken" failure of parallel coding agents. Before writing, each agent's change intent (files/regions it will touch) is declared, and a deterministic admission layer lets it write only if the scope does not collide with another agent's. On 30 frozen feature pairs from CooperBench (15 labelled conflicting, 15 clean), three seeds and four coordination arms (360 runs), static admission raised pair pass rate from 23.3% (unconstrained parallel) to 50.0% and integration success from 65.6% to 96.7%; on conflicting pairs, from 6.7% to 60.0%. But it did so by **serializing 96.7% of executions, including 93.3% of clean pairs**. A more selective dynamic policy serialized less but failed closed on undeclared scope in 46 of 90 runs, dropping pair pass to 22.2%. The author states it shows a reliability mechanism, not a wall-clock speedup.

## Detailed notes
- Setup: DeepSeek V4 Pro wrote 60 feature-level planner declarations once (frozen across arms); DeepSeek V4 Flash did the coding. Confirmatory follow-up to arXiv 2607.21909.
- Static admission: pair pass 23.3% to 50.0% (+26.7 pp, 95% bootstrap CI 9.6 to 60.0); integration success 65.6% to 96.7%.
- Dynamic admission: serialized 66.7% of conflict cases and 13.3% of clean ones, but 46 of 90 executions blocked on undeclared scope; 45 of those 46 targeted files already in the declarations, i.e. region under-coverage and weak amendment handling.
- Provider calls were physically sequential, so no wall-clock speedup is established.
- Artifacts, hashes and analysis are published for reproduction.
- Caveats: single author, small benchmark, one model family; abstract-level reading only.

## Key quotes
- "Parallel coding agents can produce locally valid changes that fail when combined." (Abstract)
- "static admission serialized 96.7% of executions, including 93.3% of clean cases, and therefore recovered reliability largely by collapsing toward serial execution." (Abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: 27.67% of open agent PRs conflict with their base (S-084); collisions are a design problem | Unconstrained parallel agents passed only 23.3% of feature pairs; declaring scope before writing made combined changes far more reliable, mostly by serializing | ✅ consistent (small experiment) |

## Relevance to our framework
- **(a) Pattern:** *declare scope before writing; serialize what overlaps*. Most of the reliability gain comes from not running overlapping work concurrently, which is cheap to decide at planning time.
- **(b) Lightest adoption:** the "allowed paths" field proposed from S-573 doubles as a declared scope; at `factory start` (or dispatch) the service warns when another open item by anyone declares overlapping paths, and suggests sequencing. A warning, not a lock: git and the merge queue remain the real arbiter.
- **(c) Values:** serves *safe by structure* (5) and *borrow proven parts* (4: no lock service; git and the merge queue decide). A hard admission lock would strain *thin by default* (1) and, per this paper, mostly turns parallel into serial anyway.
