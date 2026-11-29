# I-012: Contributor tiers by role, enforced in git

> **Idea** · **ID:** I-012 · **Status:** adopted (refined) · **Date:** 2026-11-29
> **Origin:** [S-067](../sources/articles/epilot-entire-company-ships-code-non-engineers.md), [S-057](../sources/social/ashesh-jain-coram-everyone-ships-code.md), [S-066](../sources/papers/anthropic-working-with-ai-enterprise-interviews.md), [S-073](../sources/papers/anthropic-ai-assistance-coding-skill-formation.md) · **Related:** [F-003](../findings/F-003-three-lanes-one-factory.md), Q9

## The idea
Anyone with context can build, but tiers decide what they can do: non-engineers and agents open PRs, engineers merge, and production stays behind IT or engineering. Juniors and non-engineers get a learning mode that explains changes.

## Why it matters
Lets the whole company contribute without risking production, and protects the learning of juniors who will be tomorrow's reviewers.

## How it could apply to our factory
Role-based permissions mapped to the repository host's own permissions (our layer only narrows them, per Q10 research).

## Open questions / risks
Where do non-engineers' builds go: product PRs or a separate internal-apps space (S-068)?

## Verdict
Adopted 2026-11-29 and refined into three levels, Ship / Build / Propose, by role and area. See [F-005](../findings/F-005-everyone-builds.md).
