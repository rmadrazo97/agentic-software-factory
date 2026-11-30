# I-036: One onboarding PR, nothing runs before merge

> **Idea** · **ID:** I-036 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-242](../sources/platforms/stackagn-renovate-managers-onboarding-pr-and-linguist.md), [S-222](../sources/platforms/brown-claude-code-init-memory-and-large-codebases.md) · **Related:** [F-010](../findings/F-010-onboarding-and-multi-app.md), Q2

## The idea
Onboarding produces one PR per repo with detected facts, readiness and context drafts. The factory does nothing else until a human merges it.

## Why it matters
The client sees and approves everything the factory believes about their code.

## Verdict
Adopted 2026-11-29: onboarding opens PRs and nothing runs before a human merges (onboarding §1).
