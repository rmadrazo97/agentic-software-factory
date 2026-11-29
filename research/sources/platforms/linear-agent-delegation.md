# Linear: agents in Linear, delegating issues to agents, and the Agent Interaction Guidelines

> **Source record**
> - **ID:** S-082
> - **Author / org:** Linear (product documentation and developer guidelines)
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (living documentation; no last-updated date shown)
> - **URL:** https://linear.app/docs/agents-in-linear ; https://linear.app/docs/assigning-issues (section "Delegating to agents" and "Automated delegation to third-party agents") ; https://linear.app/developers/aig (Agent Interaction Guidelines)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the three pages (text only; screenshots not inspected). Linear's developer API docs and the Linear Agent product page were not read
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Linear, the tracker several factory builders use as their single source of work state (see S-076), implements a clear **ownership model for mixed human/agent work**: an issue is *delegated* to an agent while a human remains the *assignee*, and "the assignee remains responsible for the work, while the agent contributes on their behalf". Agents are first-class workspace members (installed by admins, scoped to teams, visible in views, search and Insights by "Delegate"), triggered by delegation or @mention, and steered by workspace- and team-level guidance. Triage rules and Loops can **auto-assign a human and delegate to an agent** in one flow; third-party agents run under that teammate's identity. Linear's Agent Interaction Guidelines add six behavioural rules, ending with "an agent cannot be held accountable". This is a ready-made routing and accountability pattern for a factory where humans and agents share one backlog.

## Detailed notes

**Agents in Linear (docs)**
- Agents are installed by workspace admins (from the integrations directory), who choose which teams can access each agent; managed under AI & Agents settings.
- With granted scopes, agents can be @mentioned, receive delegated issues, create and reply to comments, and collaborate on projects and documents. They cannot sign in, access admin functions or manage users. Agents are not billable seats.
- Triggers: delegate an issue (by assigning it to the agent) to start work; @mention in comments or descriptions.
- Visibility: delegated issues still appear in the human's **My issues**; custom views and Insights can filter or slice by **Delegate** to monitor agent involvement and workload.
- **Agent guidance:** workspace-level and team-level instructions (Markdown, version history) automatically given to agents, e.g. which repo to use, how to reference issues in commits/PRs, review steps. Team guidance takes priority when both exist. Agents may interpret guidance differently.

**Assigning issues: delegation and automation (docs)**
- "Delegate an issue to an agent while keeping a human teammate as the assignee." The agent can be changed or removed ("No agent") at any time; the agent must have access to the issue's team.
- Assigned and delegated issues appear in My Issues and in views filtered by Assignee or Agent; assignment and delegation history is in the activity feed; search and Insights can report by assignee or delegated agent "to understand ownership patterns and automation coverage".
- Triage rules (Business/Enterprise) can route issues entering Triage to a team, set an assignee, and **delegate to an agent in the same flow**.
- Automated delegation to third-party agents: some agents need a teammate's connected account. With triage rules, Linear uses the **automatically assigned teammate's identity for the agent session**; with Loops, an active teammate must be assigned before delegating (the Loop can do it).
- "Open in coding tool": issues can be opened in Cursor, Claude Code, Codex or custom tools with the issue's data and a custom prompt template (e.g. always ask for a plan before code), which is the human-hours path into the same issue.

**Agent Interaction Guidelines (developer guidelines, "evolving")**
1. Disclose that it's an agent; never mistakable for a person.
2. Inhabit the platform natively, using the same actions humans use (status changes, links).
3. Provide instant feedback when invoked ("silence leads to uncertainty").
4. Be clear and transparent about internal state (thinking, waiting for input, executing, done), with inspectable reasoning, tool calls and prompts (Agent Session view).
5. Respect requests to disengage; resume only on a clear signal.
6. An agent cannot be held accountable: a clear delegation model; final responsibility stays with a human, and the UI shows the responsible human on delegated issues.

## Key quotes
1. "Delegate an issue to an agent while keeping a human teammate as the assignee. The assignee remains responsible for the work, while the agent contributes on their behalf." (Assigning issues, Delegating to agents)
2. "When a triage rule delegates the issue, Linear uses the automatically assigned teammate's identity for the agent session." (Assigning issues, Automated delegation)
3. "An agent can carry out tasks, but the final responsibility should always remain with a human." (AIG, principle 6)
4. "When both exist, team guidance takes priority." (Agents in Linear, Guiding agents)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1: "A consulting client also needs an accountable human" | Platform-level rule: every delegated issue keeps a responsible human assignee; agents "cannot be held accountable" | ✅ confirmed (as a product design pattern) |
| Otherwise | Assignee/delegate split, triage-rule auto-delegation, team-scoped guidance | New topic (Q9) |

## Relevance to our framework
- **Routing between autonomous queue and human sessions:** adopt the **assignee (human, accountable) vs delegate (agent, executes)** split for every factory ticket, including tickets an autonomous loop creates. Triage rules can auto-route a ticket to a human owner and an agent in one step; reporting by delegate shows automation coverage per team.
- **AMS:** triage rules delegating incoming bugs to an agent under the on-call human's identity give a clean "agent works, on-call owns" model.
- **Human hours:** the same issue can be picked up in a person's own coding tool with a standard prompt template, so human-driven and factory-driven work share one ticket and one history.
- **Agent UX rules** (disclose, instant ack, visible state, disengage on request) are a good checklist for factory agents posting into human channels; layered guidance (workspace → team) maps onto our core + client overlay control model.
