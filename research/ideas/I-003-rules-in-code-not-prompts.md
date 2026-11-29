# I-003: Enforce rules in code, explain them in prompts

> **Idea** · **ID:** I-003 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-034](../sources/social/langfuse-annabell-schaefer-build-a-simple-agent-software-factory.md), [S-025](../sources/articles/spotify-honk-background-coding-agents.md), [S-030](../sources/papers/jiang-lysenko-instant-software-factories.md) · **Related:** Q3 in [STATUS](../STATUS.md)

## The idea
"Let the prompt explain a rule, never enforce one." Policies that matter are enforced by deterministic gates that no agent can override; prompts only explain them.

## Why it matters
Prompted rules are probabilistic and cost tokens on every call. The arXiv study (S-030) shows agents loosening CI checks even with humans approving. Spotify (S-025) found deterministic verifiers more dependable than an LLM judge.

## How it could apply to our factory
Strengthens principle 3, "deterministic first" (F-001 §4): agent-protected paths (CI, policy, factory config) are guarded by out-of-band checks, not instructions.

## Open questions / risks
Where is the line between a rule worth a linter and one that stays in prose?

## Verdict
Adopted 2026-11-29: the service enforces, skills explain (ADR-0003, ADR-0004).
