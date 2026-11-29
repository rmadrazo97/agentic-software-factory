# I-013: One execution server, thin clients

> **Idea** · **ID:** I-013 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-097](../sources/platforms/anomaly-opencode.md), [S-100](../sources/platforms/qwenlm-qwen-code.md), [S-115](../sources/platforms/vercel-chat-sdk.md) · **Related:** [F-004](../findings/F-004-one-server-thin-clients.md), Q10

## The idea
Run one shared execution server per factory. The CLI, Slack, Teams, Telegram and any future web view are thin clients of its API; none holds its own logic.

## Why it matters
Adding an interface becomes adapter work, not a second system. Sessions started in chat can be continued in the CLI, and the reverse.

## How it could apply to our factory
OpenCode server as the default (ADR-0003, proposed); chat through one gateway.

## Open questions / risks
Can one server per client handle many concurrent users, or does an SMB need several?

## Verdict
Adopted 2026-11-29 as the headless service of ADR-0003 (F-004).
