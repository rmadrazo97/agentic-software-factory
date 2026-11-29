# I-018: Doors, not a harness

> **Idea** · **ID:** I-018 · **Status:** liked (your idea) · **Date:** 2026-11-29
> **Origin:** own idea; supported by [S-044](../sources/platforms/warp-factories.md), [S-039](../sources/platforms/devin.md), [S-091](../sources/platforms/conductor-parallel-agents-and-cloud-multiplayer.md), [S-086](../sources/platforms/bloopai-vibe-kanban.md) · **Related:** [F-004](../findings/F-004-one-server-thin-clients.md), [ADR-0003](../../docs/adr/0003-doors-not-a-harness.md), Q10

## The idea
The factory is a headless service. People keep their own agents and reach it through doors: a CLI for experienced engineers (used from Claude Code, Codex, Cursor…), a remote MCP server for everyone else (used from Claude, ChatGPT, Cursor…), and chat. The doors give access to context, agents, spawning runs, handoffs, requests and approvals. Two ways in: build *with* the factory, or request *from* it.

## Why it matters
No harness to build or maintain, no tool forced on clients, and non-engineers need no local setup. Vendor neutrality comes almost for free because MCP and CLIs work with every major agent.

## How it could apply to our factory
One API with a small set of actions; CLI, MCP and chat gateway are generated or thin clients of it. Autonomous lanes run on pluggable headless runners. Gates are enforced by the service.

## Open questions / risks
- Prompt injection through the MCP door (Q17); identity and tiers must be server-side.
- People's own agents won't follow our skills unless loaded; ship skill packs per tool.

## Verdict
Liked: you proposed it. Mark as adopted when you accept ADR-0003.
