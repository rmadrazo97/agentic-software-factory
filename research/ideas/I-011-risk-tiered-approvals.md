# I-011: Risk-tiered approvals instead of one human gate

> **Idea** · **ID:** I-011 · **Status:** candidate · **Date:** 2026-11-29
> **Origin:** [S-077](../sources/articles/lethain-small-change-code-review.md), [S-069](../sources/articles/intercom-ai-approving-pull-requests.md), [S-090](../sources/articles/linear-code-review-at-linear.md), [S-080](../sources/social/hn-ai-agents-shifted-bottleneck-to-code-review.md) · **Related:** [F-003](../findings/F-003-three-lanes-one-factory.md), Q9

## The idea
CI and path rules decide each change's tier. AI may approve the lowest tier; sensitive paths need a second human; the person who prompted a change can never be its only approver; anyone can demand a human review.

## Why it matters
A blanket human gate becomes the bottleneck (Shopify, S-070); no gate is unsafe. Tiers spend human review where the risk is.

## How it could apply to our factory
Replaces the single "human gate" in F-001 principle 1 and the verification plane; the tier policy is a per-client setting (observe mode first, I-006).

## Open questions / risks
Which tiers ship by default for each company size?

## Verdict
*Pending: your call (liked / adopted / rejected).*
