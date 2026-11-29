# I-001: Paired eval cases

> **Idea** · **ID:** I-001 · **Status:** candidate · **Date:** 2026-11-29
> **Origin:** [S-034](../sources/social/langfuse-annabell-schaefer-build-a-simple-agent-software-factory.md) · **Related:** Q3 in [STATUS](../STATUS.md)

## The idea
When a failure becomes an eval case, add a near-identical case where the behavior was correct, changing one fact. Run both before merging.

## Why it matters
A fix can "pass" by over-correcting and breaking good behavior. The pair proves the fix catches the failure *and* leaves the good case alone, which is cheap protection against over-fitting.

## How it could apply to our factory
Part of the graduation protocol in the Learning plane (F-001 §4, principle 6): every graduated rule enters the eval set as a pair.

## Open questions / risks
Who constructs the "good twin" (the agent or the human)? How do we keep pairs from drifting as the product changes?

## Verdict
Kept as a candidate, 2026-11-29: skill content for the validation contract (F-007), not a design element yet. Revisit when the eval set is designed.
