# ADR-0003: Doors, not a harness

- **Status:** Accepted (2026-11-29)
- **Date:** 2026-11-29
- **Note (2026-11-29):** preview consequence reworded: v1 opens no live preview; see the [decision log](../decisions/README.md), round 2, item 17.
- **Note (2026-12-12):** the web console becomes a fourth thin door of the same API (GH-115). It holds the owner's decisions (accept, adjust, cancel) behind a GitHub sign-in no older than 8 hours; change 2 of GH-115 adds `console` as a door kind. Which doors may decide is the owner's `decisionDoors` setting; see the [decision log](../decisions/README.md#round-12-decision-doors-gh-115-2026-12-12), decision 24a.
- **Evidence:** [F-004](../../research/findings/F-004-one-server-thin-clients.md), [F-003](../../research/findings/F-003-three-lanes-one-factory.md)
- **Replaces:** an earlier draft of this ADR that made OpenCode the base everyone would use.

## Context
People already have coding agents they like (Claude Code, Codex, Cursor, Copilot) or chat assistants (Claude, ChatGPT). Building or imposing our own harness adds code, forces a tool choice on clients, and goes against the thin-layer goal. The factory still has to run agents on its own for the autonomous lanes (development, maintenance and feature requests from end users).

## Decision
1. **The factory is a headless service:** orchestration, context, agents (roles and skills), work items and gates, exposed through one API. It is not a harness.
2. **People reach it through doors, using their own tools:**
   - **CLI** for experienced engineers, called from whatever agent they use (Claude Code, Codex, Cursor and so on), shipped with an Agent Skill that teaches their agent how to use it.
   - **Remote MCP server** (HTTP with OAuth) for everyone else, added as a connector in Claude, ChatGPT, Cursor or any MCP client. No local setup.
   - **Chat gateway** (Slack, Teams, Telegram) for requests, status and approvals.
   All three are thin clients of the same API and expose the same small set of actions.
3. **Two ways in, one system:** *build with the factory* during working hours (the person drives their own agent and uses the factory's context, agents and handoffs), or *request from the factory* (a person asks for a feature and the factory ships it autonomously through the gates).
4. **Autonomous lanes run on pluggable headless runners** (for example the Claude Agent SDK, `codex exec`, OpenCode server or Goose) behind ADR-0002's harness seam. We configure them; we don't build or fork them.
5. **Gates are enforced server-side** at work-item, PR and merge level, whatever tool a person uses.

## Consequences
- Our code shrinks to the service, the CLI, the MCP server and the chat gateway, all over one API.
- Clients keep their own tools, which lowers adoption friction and keeps us vendor-neutral.
- Non-engineers never need a local dev setup: their work runs on factory runners and is checked through run evidence on the pull request, plus the client's CI preview where one exists.
- The MCP door is an attack surface for prompt injection (Q17); identity, contributor tiers and approval tiers must be enforced by the service, not by the client tool.
- Agents in people's own tools won't follow our skills unless loaded; we ship skill packs and AGENTS.md for the major tools, and the gates catch the rest.
