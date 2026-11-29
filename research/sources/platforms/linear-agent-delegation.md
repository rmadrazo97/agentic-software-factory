# Linear: assigning issues, delegating to agents, and automated delegation in triage

> **Source record**
> - **ID:** S-082
> - **Author / org:** Linear (product documentation)
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (living documentation; no last-updated date shown)
> - **URL:** https://linear.app/docs/assigning-issues (sections "Delegating to agents", "Managing assigned issues", "Automation", "Automated delegation to third-party agents", "Open issues in coding tools"); context from https://linear.app/docs/agents-in-linear and https://linear.app/developers/aig
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the assigning-issues page and the two context pages (text only; screenshots not inspected)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)
> - **Related record:** S-089 (another group's record of Linear's Agent Interaction Guidelines, agent platform, agent sessions and cloud coding agent). This record is deliberately narrower: the **ownership and routing rules** on the "Assigning issues" page, which S-089 does not cover.

## Summary
Linear's assignment docs specify how one backlog is shared by humans and agents: an issue is **delegated** to an agent while a human stays the **assignee**, and "the assignee remains responsible for the work, while the agent contributes on their behalf". Delegated work stays in the human's My Issues, inbox and history, and can be reported by assignee or by agent to see "ownership patterns and automation coverage". Crucially for an always-on factory, **triage rules and Loops can assign a human and delegate to an agent in the same automated flow**, and third-party agents then run under that auto-assigned teammate's identity; Loops must assign an active teammate before delegating. The same page offers the human-hours path into the same ticket: open the issue in Cursor, Claude Code or Codex with a standard prompt template. Together this is a concrete, shipped routing-and-accountability model for autonomous queues and human sessions sharing one tracker.

## Detailed notes

**Delegating to agents**
- Delegate to an agent while keeping a human teammate as assignee; assignee stays responsible, the agent contributes on their behalf.
- The agent can be changed or removed ("No agent") at any time; it needs access to the issue's team (team membership set by an admin when the agent is installed).

**Managing assigned and delegated issues**
- Assigned issues, including those delegated to an agent, appear in the assignee's My Issues; also in custom views filtered by Assignee or Agent.
- Assignment and delegation history is tracked in the issue's activity feed (who changed what, when).
- Assignees are subscribed automatically and notified in their Inbox.
- Search and Insights can filter or report by assignee or by delegated agent, "helping teams understand ownership patterns and automation coverage" (Insights on Business/Enterprise plans).

**Automation**
- Options include auto-assigning yourself to issues you create, templates that pre-fill the assignee, triage responsibility, and auto-assign + status change when a teammate creates a Git branch from an issue.
- Triage rules (Business/Enterprise) route issues entering Triage by team, status or label, set an assignee, and "can also delegate issues to an agent as part of the same flow".
- Automated delegation to third-party agents: some agents need a teammate's connected account. With basic triage rules, Linear uses the **automatically assigned teammate's identity** for the agent session (assignment and delegation can come from different rules; a pre-existing manual assignment does not supply this identity). With Loops, an active teammate must be assigned before delegating; the Loop can do the assignment itself.

**Open issues in coding tools (human path)**
- Configure Cursor, Claude Code, Codex or custom tools; open an issue in the tool with all its data plus a custom prompt. Prompt templates can carry standing instructions, e.g. always produce a detailed plan before writing code.

**Context from the agents docs and AIG (summarised; see S-089 for detail)**
- Agents are triggered by delegation or @mention; workspace- and team-level agent guidance (team guidance wins when both exist).
- AIG principle 6, "an agent cannot be held accountable": final responsibility always stays with a human, and the UI shows the responsible human on delegated issues.

## Key quotes
1. "Delegate an issue to an agent while keeping a human teammate as the assignee. The assignee remains responsible for the work, while the agent contributes on their behalf." (Delegating to agents)
2. "Rules can also delegate issues to an agent as part of the same flow for even greater automation during triage." (Automation)
3. "When a triage rule delegates the issue, Linear uses the automatically assigned teammate's identity for the agent session." (Automated delegation to third-party agents)
4. "An agent can carry out tasks, but the final responsibility should always remain with a human." (AIG, principle 6)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1: "A consulting client also needs an accountable human" | Every delegated issue keeps a responsible human assignee, including issues auto-delegated by triage rules | ✅ confirmed (as a product design pattern) |
| Otherwise | Assignee/delegate split, auto-delegation in triage, identity rules for agent sessions | New topic (Q9) |

## Relevance to our framework
- **Routing between the autonomous queue and human sessions:** adopt **assignee = accountable human, delegate = executing agent** for every factory ticket, including tickets created by autonomous loops. One triage rule both picks the accountable human and hands the work to an agent; reporting by delegate shows automation coverage per team or client.
- **AMS:** incoming bugs routed by triage rules to the on-call human and delegated to a maintenance agent under that human's identity: "agent works, on-call owns".
- **Human hours:** the same ticket can be opened in a person's own coding tool with a standard prompt template (e.g. plan first), so human-driven and factory-driven work share one ticket, one history and one owner.
- Open question for us: running agents under a human's identity simplifies permissions but blurs audit trails; our F-001 principle 7 (separate author and reviewer identities) suggests agent sessions should be attributable to both the agent and the accountable human.
