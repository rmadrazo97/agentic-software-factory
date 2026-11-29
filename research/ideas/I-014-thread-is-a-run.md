# I-014: A chat thread is a factory run

> **Idea** · **ID:** I-014 · **Status:** candidate · **Date:** 2026-11-29
> **Origin:** [S-107](../sources/platforms/anthropic-claude-tag-slack.md), [S-109](../sources/articles/cursor-slack-and-teams-integrations.md), [S-110](../sources/articles/factory-delegations-slack-and-teams.md), [S-111](../sources/articles/github-copilot-cloud-agent-in-teams.md) · **Related:** [F-004](../findings/F-004-one-server-thin-clients.md), Q10

## The idea
A mention starts a run; the thread is its session; anyone in the thread can steer; progress is one message edited in place; buttons approve gates; a link hands off to the CLI or PR.

## Why it matters
It is the pattern every major coding-agent product converged on, so users already know it, and it needs no UI of our own.

## How it could apply to our factory
The interaction contract of the chat gateway; approval buttons map to the risk tiers of I-011.

## Open questions / risks
How to handle Teams, which hides thread history from bots in some setups?

## Verdict
Kept as a candidate, 2026-11-29: decide when the chat door is designed.
