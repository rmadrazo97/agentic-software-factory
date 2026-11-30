# I-007: Three lanes, one system

> **Idea** · **ID:** I-007 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-058](../sources/platforms/garrytan-gstack.md), [S-088](../sources/platforms/anthropic-claude-code-cloud-scheduled-tasks-and-projects.md), [S-085](../sources/platforms/humanlayer-multiplayer-agent-workspace.md) · **Related:** [F-003](../findings/F-003-three-lanes-one-factory.md), Q9

## The idea
Autonomous development, autonomous maintenance and human hours are lanes over the same skills, gates and tracker. A lane is just a trigger (backlog, event, person) plus an approval mode.

## Why it matters
Avoids building three systems. Anything a person does in their session, the factory can do unattended, and the reverse, so improvements to skills and gates help every lane at once.

## How it could apply to our factory
The core concept of the operating model (Phase 3) and of routing (Phase 4).

## Open questions / risks
Do maintenance incidents need a faster path than the digest (on-call), and who holds it for a solo client?

## Verdict
Adopted 2026-11-29: lanes are a map in `factory.yaml` (F-003, ADR-0004).
