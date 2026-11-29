# I-006: Observe mode before enforcement

> **Idea** · **ID:** I-006 · **Status:** rejected · **Date:** 2026-11-29
> **Origin:** [S-015](../sources/articles/addy-osmani-practical-guide-to-shipping-with-claude-code.md) · **Related:** Q5 in [STATUS](../STATUS.md)

## The idea
Run any new approval policy or gate in *observe mode* first: it logs what it would have decided, humans compare that with their own decisions for a week or two, and only then is it enforced.

## Why it matters
Lets you tune gates on real traffic without blocking work or approving bad changes, and gives clients evidence before they hand over approval power.

## How it could apply to our factory
The default rollout for every new gate or autonomy level, in both delivery lines. It pairs naturally with an autonomy ladder (decision D1).

## Open questions / risks
How long is long enough to observe? What agreement rate unlocks enforcement?

## Verdict
Rejected 2026-11-29 as a duplicate: merged into shadow, then promote (I-020).
