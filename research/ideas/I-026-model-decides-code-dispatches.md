# I-026: The model decides, plain code dispatches

> **Idea** · **ID:** I-026 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-165](../sources/social/dair-ai-top-papers-week-2026-11-29.md) · **Related:** Q4

## The idea
Agents state what evidence they need and judge results; plain code runs and schedules the jobs (tests, builds, CI, compute).

## Why it matters
Unaided agents wasted about half their compute; this split removed over 80% of the waste. It also keeps runs predictable and cheap.

## How it could apply to our factory
Orchestration and cost control in Operations; matches "deterministic first".

## Verdict
Adopted after three independent Fable reviews, 2026-11-29. Already our design ("deterministic first"); adds that agents state the evidence they need in the work item. See F-001 principle 3.
