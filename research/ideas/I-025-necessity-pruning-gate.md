# I-025: Necessity pruning before a change ships

> **Idea** · **ID:** I-025 · **Status:** adopted (modified) · **Date:** 2026-11-29
> **Origin:** [S-165](../sources/social/dair-ai-top-papers-week-2026-11-29.md) · **Related:** Q22

## The idea
Before a PR, the factory tries reverting each part of the change and reruns the tests; parts that aren't needed are removed. It reports a "code necessity" score next to pass/fail.

## Why it matters
About 11% of agent code is unneeded and most of it changes behavior. Pruning keeps the codebase small and makes review lighter.

## How it could apply to our factory
Quality gate in the verification funnel; feeds the reviewer brief (I-021) and code-health tripwires (F-006).

## Verdict
Adopted with changes after three independent Fable reviews, 2026-11-29: **advisory only**. It runs in shadow mode first, never blocks and never deletes code by itself; it adds a "necessity" line to the reviewer brief (F-006) and a step in the verify method (F-007).
