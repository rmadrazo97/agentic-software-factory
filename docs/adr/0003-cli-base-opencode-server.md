# ADR-0003: OpenCode server as the default execution service

- **Status:** Proposed (awaiting your decision)
- **Date:** 2026-11-29
- **Evidence:** [F-004](../../research/findings/F-004-one-server-thin-clients.md)

## Context
The MVP interface is a CLI, and we want to build on an existing coding-agent harness rather than write our own. ADR-0002 requires vendor neutrality, and we want our own layer to be as thin as possible. Later interfaces (Slack, Teams, Telegram) must reach the same work without a second system.

## Decision (proposed)
- Use **OpenCode** (MIT) as the default harness and run it as a **shared server** (`opencode serve`).
- Package the factory as **one OpenCode server plugin, configuration and skill packs** in the Agent Skills `SKILL.md` format.
- The CLI MVP is OpenCode's own client connected to that server. Chat apps connect through one gateway (separate decision).
- Keep **Claude Code (Agent SDK)** and **Codex** as harness adapters behind ADR-0002's harness seam, for clients committed to those vendors.
- **Pin OpenCode versions** and re-test the plugin on each upgrade.

## Alternatives considered
- **Claude Code as the base:** richest extension points and headless mode, but proprietary and Claude-only.
- **Codex CLI as the base:** Apache-2.0, but only the OpenAI Responses API, and the project accepts no outside contributions.
- **Goose or Pi as the base:** viable fallbacks; Goose has weak policy controls, Pi needs us to build permissions and subagents.

## Consequences
- Our code shrinks to a plugin, a gateway and an identity link.
- We depend on OpenCode's young V2 plugin API, which already broke compatibility once. Mitigation: version pinning, a thin internal interface between our plugin and OpenCode, and Goose or Pi as fallbacks.
- Skills stay portable across all major harnesses.
