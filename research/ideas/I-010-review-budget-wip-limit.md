# I-010: Review budget as the work-in-progress limit

> **Idea** · **ID:** I-010 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-079](../sources/papers/chen-stratton-ai-in-the-firm-review-bottleneck.md), [S-080](../sources/social/hn-ai-agents-shifted-bottleneck-to-code-review.md), [S-070](../sources/articles/shopify-reflexive-ai-memo-and-engineering-playbook.md) · **Related:** [F-003](../findings/F-003-three-lanes-one-factory.md), Q9

## The idea
Autonomous lanes may never have more PRs waiting than the client's reviewers can handle. The budget is set per client and enforced by the factory.

## Why it matters
Review capacity, not agent capacity, caps throughput. Exceeding it creates reviewer fatigue, rubber-stamping and stale, conflicting PRs.

## How it could apply to our factory
A per-client setting in the control plane; also a basis for pricing and SLOs (Q4, Q19).

## Open questions / risks
How to measure a client's real review capacity before the engagement starts?

## Verdict
Adopted 2026-11-29: `maxOpenPRs` in the spec (F-003).
