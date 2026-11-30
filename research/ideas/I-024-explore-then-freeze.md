# I-024: Explore live, then freeze into a fixed test

> **Idea** · **ID:** I-024 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-160](../sources/platforms/evidence-mobile-mcp-and-mobilewright.md), [S-158](../sources/platforms/evidence-playwright-test-agents.md) · **Related:** [F-007](../findings/F-007-self-built-qa-gates.md), Q23

## The idea
An agent proves a flow once in a real browser, device or VM, then writes it as a deterministic test that runs in CI without an agent, with screenshots or video as evidence.

## Why it matters
Expensive agent testing happens once; cheap fixed tests guard the flow forever after.

## Verdict
Adopted 2026-11-29: part of the verify method (F-007).
