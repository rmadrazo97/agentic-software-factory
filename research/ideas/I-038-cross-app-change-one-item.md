# I-038: A cross-app change is one work item

> **Idea** · **ID:** I-038 · **Status:** adopted (revised) · **Date:** 2026-11-29
> **Origin:** [S-232](../sources/platforms/multi-nx-polygraph-synthetic-monorepo-meta-harness.md), [S-229](../sources/platforms/multi-sourcegraph-batch-changes-and-agentic-batch-changes.md), [S-235](../sources/platforms/multi-pact-consumer-contracts-and-can-i-deploy.md) · **Related:** [F-010](../findings/F-010-onboarding-and-multi-app.md), Q2

## The idea
One plan, one agent per repo, linked PRs, one CI view; consumers merge before providers change a contract; contract checks gate deploys.

## Why it matters
Client and server changes ship together safely.

## Verdict
Adopted as revised, 2026-11-29: the merge-order engine is cut; a cross-app change is one work item with linked PRs, and contract checks run as CI requirements (onboarding §6).
