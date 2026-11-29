# I-017: Write every skill in the Agent Skills format

> **Idea** · **ID:** I-017 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-095](../sources/platforms/anthropic-claude-code-headless-and-agent-sdk.md), [S-096](../sources/platforms/openai-codex-cli.md), [S-097](../sources/platforms/anomaly-opencode.md), [S-099](../sources/platforms/earendil-pi-coding-agent.md) · **Related:** [F-004](../findings/F-004-one-server-thin-clients.md), Q10

## The idea
All factory skills use the Agent Skills `SKILL.md` format, which Claude Code, Codex, OpenCode, Pi and Goose all read.

## Why it matters
Our real IP, the skills and SOPs, stays portable across harnesses and vendors at zero cost, which makes vendor neutrality cheap.

## How it could apply to our factory
Content standard for all packs; harness adapters only change where skills are installed.

## Open questions / risks
Do harness-specific extras (hooks, plugins) need a parallel neutral format?

## Verdict
Adopted 2026-11-29: processes are `SKILL.md` (ADR-0004).
