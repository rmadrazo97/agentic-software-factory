# Omnara (omnara-ai/omnara): open-source managed agent platform — durable agent event log, tool permission modes, and a cross-agent "open interactions" inbox (relaunched September 2026)

> **Source record**
> - **ID:** S-586
> - **Author / org:** Omnara
> - **Type:** platform/repository (open-source platform; README and in-repo docs)
> - **Date:** relaunch 2026-09-02 (changelog entry dated 2026-09-09); last commit 2026-11-30
> - **URL:** https://github.com/omnara-ai/omnara (README, LICENSE, docs/changelog.mdx, docs/tools/permissions.mdx, docs/events/interactions.mdx); docs https://docs.omnara.com
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for README, permissions and interactions pages, and the September 2026 changelog entry; other changelog entries read by heading only. 🟡 The product's earlier (2025) form as a mobile "command center" for Claude Code sessions is not documented in this snapshot; we did not verify it.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (Apache-2.0; docs paraphrased)

## Summary
Omnara today describes itself as "the open-source managed agent platform": a self-hostable (Apache-2.0) alternative to Claude Managed Agents and OpenAI's Agents API. Agents run on any model and on "machines" (sandboxes from twelve providers, or a laptop/VM/container running the `omnarad` daemon with outbound-only connections); every step is saved in Postgres, so agents resume after crashes. Its most transferable mechanism is the **interaction**: when a tool set to `always_ask` is called, or the agent calls `ask_question`, the agent pauses and an interaction opens; one endpoint lists **open interactions across every agent in a project**, giving a single "needs you" inbox answerable from the dashboard, API, Slack, Discord or GitHub. Permissions are enforced by the platform per tool (`always_allow`, `always_ask`, `always_deny`), not by the prompt. Note that the brief lists Omnara among multi-session control tools; the September 2026 relaunch moved it from that niche to a general agent platform.

## Detailed notes

### Architecture (README)
- One REST API for the app, CLI and dashboard: launch agents, send input, answer approvals, stream events.
- Postgres holds every agent's event log, which *is* the agent's state; stateless workers run the agent loop and are used only during a turn.
- Machines run `omnarad`, which connects out to Omnara; no inbound ports or SSH keys. If a laptop goes offline, the agent can continue in a sandbox and sync work back with git.
- Live config changes (model, tools, permissions, instructions) apply at the next model call; cron schedules; Slack/Discord/GitHub integrations; webhooks; RBAC; multi-tenant; TypeScript SDK, CLI and an MCP server.
- Comparison table (Omnara's own): Omnara open source with any model and self-hosted history; Claude Managed Agents closed, Anthropic cloud, "$0.08 per active session-hour" plus tokens; OpenAI Agents API with history stored by OpenAI.

### Permissions (tools/permissions.mdx)
- Three tool kinds by who executes them: built-in (Omnara; default `always_allow`), MCP (default `always_ask`), custom (your own system; default `always_allow`).
- Modes: `always_allow` (runs immediately), `always_ask` (call pauses in `awaiting_permission`, a permission interaction opens, a human approves or denies, the agent continues knowing the outcome), `always_deny` (refused, model told). Per-server default with per-tool overrides. Changing a mode requires a new config and an agent update.
- Approval prompts for integration tools show the destination alongside the action.

### Interactions (events/interactions.mdx)
- Two kinds: `permission` (from an `always_ask` tool) and `question` (from the `ask_question` built-in tool, options composed by the agent).
- The parent tool call waits while the interaction is `open`; it ends `resolved` or `canceled` (work canceled, superseded or archived).
- Find open interactions per agent, or **across all agents in a project, including subagents**, filterable by kind; each carries `agent_id`. Open interactions also arrive as `tool_call_update` frames on the event stream and via webhooks.
- Uniform form schema: `title`, `context` (label/value pairs to show verbatim, described as "the approver's evidence"), `questions` with options; permission forms always have Allow at index 0 and Deny at index 1 (Deny accepts free text as the reason).

### Relaunch (changelog, 2026-09-09)
- "On September 2, we relaunched Omnara as the open-source alternative to Claude Managed Agents." Emphasis on durable execution, choice of models and machines, skills, live steering, approvals in Slack, schedules and an API for embedding in products.

## Key quotes
1. "Each tool can run immediately, ask a person first, or be blocked. The platform enforces the setting, and the agent waits until someone approves or denies the call." (README, Permissions)
2. "Interactions pause an agent when it needs a person to approve an action or answer a question." (interactions.mdx)
3. "Show all of them; they're the approver's evidence." (interactions.mdx, on the `context` pairs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: Omnara as a multi-session control tool for developers | Since 2026-09-02 it is a general open-source managed agent platform; the cross-agent interactions inbox still serves the "needs you" role | ⚠️ differs: product pivoted |

## Relevance to our framework
- **(a) Pattern:** a *typed interaction object* (permission or question) that pauses the run, carries evidence as label/value context, and is listed **across all agents** from one endpoint — the "needs you" inbox as an API, not a UI.
- **(b) Lightest adoption:** the factory's "Needs you" digest (F-003) can use the same shape: one service-side list of open asks (item, run, kind, title, evidence pairs, options), served identically through CLI, MCP and chat. No new store: an open ask is a run-log entry with a state.
- **(c) Values:** serves *doors, not a harness* (one API behind every door) and *protect human attention* (evidence travels with the ask). Platform-enforced tool permissions match *safe by structure*. Omnara as a whole would be a harness and a store we do not need; borrow the schema, not the platform.
