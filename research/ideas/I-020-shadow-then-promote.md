# I-020: Shadow, then promote

> **Idea** · **ID:** I-020 · **Status:** adopted (modified) · **Date:** 2026-11-29
> **Origin:** [S-125](../sources/platforms/automerge-claude-approvals-policy-and-classifiers.md), [S-143](../sources/platforms/sustain-devin-review-and-autoapprover.md), [S-128](../sources/platforms/automerge-graphite-merge-queue-and-ai-reviews.md), [S-136](../sources/papers/learning-meta-radar-diff-risk-score-auto-review.md) · **Related:** [F-006](../findings/F-006-autonomous-shipping.md), Q22

## The idea
Every new rule, classifier or agent first runs in shadow mode and is scored against managers' real decisions. It gains authority (a lower-effort lane, a higher daily cap) only when it agrees.

## Why it matters
This is how the factory learns its criteria from managers and users, and how autonomy grows safely per client.

## How it could apply to our factory
The learning loop for approvals; generalizes I-006 (observe mode).

## Verdict
Adopted with changes, 2026-11-29: as a practice only. Promotion is a human-merged Policy change; promotion fields stay deferred (F-006). Absorbs I-006.
