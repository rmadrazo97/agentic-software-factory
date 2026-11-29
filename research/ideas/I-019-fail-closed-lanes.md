# I-019: Fail-closed shipping lanes

> **Idea** · **ID:** I-019 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-136](../sources/papers/learning-meta-radar-diff-risk-score-auto-review.md), [S-145](../sources/platforms/sustain-pr-agent-risk-checks-and-gated-auto-approval.md), [S-130](../sources/platforms/automerge-coderabbit-merge-risk-and-triage.md), [S-126](../sources/platforms/automerge-renovate-dependabot-automerge-policies.md) · **Related:** [F-006](../findings/F-006-autonomous-shipping.md), Q22

## The idea
Fixed checks put every change in a lane: auto-merge, one-click approve, or full review. Missing data means the stricter lane. A model can only move a change to more review.

## Why it matters
Lets most work ship with no human while keeping risky changes safe, even when a PR tries to talk its way through.

## How it could apply to our factory
The core of the quality plane; the lane rules live in a per-client policy file.

## Verdict
Adopted 2026-11-29: fixed checks cap the lane (F-006).
