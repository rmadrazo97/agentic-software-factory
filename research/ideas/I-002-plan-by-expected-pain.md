# I-002: Plan by "expected pain"

> **Idea** · **ID:** I-002 · **Status:** rejected · **Date:** 2026-11-29
> **Origin:** [S-002](../sources/talks/horthy-12-rules-software-factory.md) · **Related:** Q1 in [STATUS](../STATUS.md)

## The idea
Decide how much planning a change deserves by *likelihood it must change later × cost of changing it*. Settle database schemas up front; don't debate button colors.

## Why it matters
Avoids both failure modes: hours of spec-writing for trivial work, and yolo prompts for decisions that are expensive to reverse.

## How it could apply to our factory
A rule in the Specification stage of the operating model (Phase 3): each work item gets a planning depth based on its expected pain, and that depth decides which human gate it needs.

## Open questions / risks
Can expected pain be estimated consistently (a checklist or a classifier)? How does it map to client approval gates?

## Verdict
Rejected 2026-11-29: covered by two-axis triage (I-029).
