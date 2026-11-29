# I-025: Necessity pruning before a change ships

> **Idea** · **ID:** I-025 · **Status:** candidate · **Date:** 2026-11-29
> **Origin:** [S-165](../sources/social/dair-ai-top-papers-week-2026-11-29.md) · **Related:** Q22

## The idea
Before a PR, the factory tries reverting each part of the change and reruns the tests; parts that aren't needed are removed. It reports a "code necessity" score next to pass/fail.

## Why it matters
About 11% of agent code is unneeded and most of it changes behavior. Pruning keeps the codebase small and makes review lighter.

## How it could apply to our factory
Quality gate in the verification funnel; feeds the reviewer brief (I-021) and code-health tripwires (F-006).

## Verdict
*Pending: your call.*
