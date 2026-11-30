# I-035: Readiness levels gate the lanes

> **Idea** · **ID:** I-035 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-220](../sources/platforms/brown-factory-agent-readiness-model.md), [S-224](../sources/platforms/brown-aws-transform-custom-and-continuous-modernization.md) · **Related:** [F-010](../findings/F-010-onboarding-and-multi-app.md), Q2

## The idea
Each app gets a readiness level (build, tests, docs, CI, security). Lanes switch on by level; gaps become fix PRs.

## Why it matters
Autonomy grows with the codebase's ability to prove changes, not by promise.

## Verdict
Adopted 2026-11-29: four readiness levels from fixed checks (onboarding §4).
