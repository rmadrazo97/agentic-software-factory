# Agent Inbox (langchain-ai/agent-inbox): an inbox UI for agent interrupts, and the `HumanInterrupt` / `HumanResponse` schema (accept, edit, respond, ignore)

> **Source record**
> - **ID:** S-588
> - **Author / org:** LangChain, Inc.
> - **Type:** platform/repository (open-source web app; README)
> - **Date:** living repo; last commit 2026-09-18
> - **URL:** https://github.com/langchain-ai/agent-inbox (README, LICENSE); hosted version dev.agentinbox.ai (not used)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for README and licence. Example repos and the video walkthrough not read.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (MIT; schema field names reproduced as facts)

## Summary
Agent Inbox is an MIT-licensed Next.js app that turns paused agent runs into an **email-style inbox**. It connects to a LangGraph deployment (deployment URL + graph/assistant ID + LangSmith key, stored in browser local storage) and lists the graph's **interrupts**. To appear, an agent calls LangGraph's `interrupt()` with a `HumanInterrupt` object: an `action_request` (action name + args, e.g. a tool call), a `config` saying which responses are allowed (`allow_accept`, `allow_edit`, `allow_respond`, `allow_ignore`), and a markdown `description` carrying the context the human needs. The human answers with one `HumanResponse` of type `accept`, `edit` (edited args), `response` (free text) or `ignore`. It is the clearest open, small schema for "an agent needs a person, here is the evidence, here are your allowed moves".

## Detailed notes
- Prerequisites: Node.js and yarn, a running LangGraph deployment (local or LangGraph Platform), a LangSmith API key.
- Configure inboxes in the sidebar: Assistant/Graph ID (required), Deployment URL (required), Name (optional). Values stay in browser local storage.
- Agents must use LangGraph's `interrupt` function (not the older `NodeInterrupt` exception) and pass a `HumanInterrupt`.
- Schema (Python TypedDicts and TS interfaces given):
  - `HumanInterruptConfig`: `allow_ignore`, `allow_respond`, `allow_edit`, `allow_accept` (booleans).
  - `ActionRequest`: `action` (string, shown as the header), `args` (dict).
  - `HumanInterrupt`: `action_request`, `config`, optional `description` (markdown, rendered as the body).
  - `HumanResponse`: `type` ∈ {`accept`, `ignore`, `response`, `edit`}, `args` = null | string | ActionRequest.
- Semantics: `accept` returns the same action request (args stringified); `edit` returns an edited action request; `response` returns a single string; `ignore` returns null. The inbox always returns a list with one response.
- The example builds the interrupt from the last tool call and uses a generated markdown description as context.
- Minimal example agents exist in Python and TypeScript repos (linked, not read).

## Key quotes
1. "We've landed on four types of actions" (README, Schema Usage: accept, edit, response, ignore)
2. "Should be detailed, and may be markdown. This will be rendered in the Agent Inbox as the description" (README, field meanings for `description`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: a "Needs you" list with a fixed ask format and a recommended default [S-059] | Agent Inbox fixes the ask format (action + args + allowed responses + description); no recommended-default field | ⚠️ partly: fixed format yes, default no |

## Relevance to our framework
- **(a) Pattern:** *interrupt = proposed action + allowed responses + evidence text*, answered with one of four typed responses; the inbox is just a list of open interrupts across runs.
- **(b) Lightest adoption:** define the factory's "ask" with the same four moves (approve as proposed, edit, reply, dismiss) plus the evidence link and a recommended default (F-003), and render it identically in CLI, MCP and chat. No LangGraph dependency.
- **(c) Values:** serves *protect human attention* (bounded choices, evidence attached) and *doors, not a harness* (a schema, not a UI). Using the app itself would tie the factory to LangGraph, against *seams, not vendors*.
