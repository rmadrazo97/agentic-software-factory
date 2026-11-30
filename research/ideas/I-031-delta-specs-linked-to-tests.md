# I-031: Delta specs linked to tests

> **Idea** · **ID:** I-031 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-175](../sources/platforms/specskills-openspec-change-proposals-and-delta-specs.md), [S-177](../sources/platforms/specskills-tessl-spec-driven-development-tile.md), [S-176](../sources/platforms/specskills-kiro-specs-feature-bugfix-quick.md) · **Related:** [F-008](../findings/F-008-intent-to-spec.md), Q1

## The idea
Each spec lists ADDED/MODIFIED/REMOVED requirements with WHEN/THEN scenarios, each linked to a test. On merge, deltas update the living spec in the repo.

## Why it matters
The spec is both the build contract and the validation contract (F-007), and it stays in sync with code.

## Verdict
Adopted 2026-11-29: `SPEC.md` deltas (F-008).
