# Linear for Agents: Agent Interaction Guidelines, delegation model, agent sessions, and the Linear cloud coding agent

> **Source record**
> - **ID:** S-089
> - **Author / org:** Linear
> - **Type:** platform documentation (user docs + developer docs + design guidelines)
> - **Date:** AIG and Agent Interaction SDK announced in changelog 2025-07-30 (per search result; changelog page not read); other pages are living docs, current as retrieved
> - **URL:** https://linear.app/developers/aig ; https://linear.app/developers/agents ; https://linear.app/docs/agents-in-linear ; https://linear.app/docs/linear-cloud-coding-agent (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the four pages. Not read: "Developing the Agent Interaction", "Interaction Best Practices", "Signals", Loops and Triage Intelligence pages, the changelog entry.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Linear treats agents as **workspace members of a special kind**: they can be @mentioned, delegated issues, comment, and work on documents and projects, but assigning an issue to an agent makes it the **delegate**, not the assignee, so a human keeps ownership and accountability. Its Agent Interaction Guidelines (AIG) set six design principles for agents working beside humans (disclose being an agent, use native platform actions, give instant feedback, expose internal state, disengage on request, and "an agent cannot be held accountable"). Every mention or delegation creates an **Agent Session** whose state (thinking, waiting for input, executing, finished) is visible to humans. Linear's own **cloud coding agent** turns delegated issues into draft PRs using Claude Code or Codex in a cloud sandbox; any teammate with repo access can follow, steer and review it; **Loops** can delegate incoming triage issues automatically, and existing GitHub permissions and review rules still decide what ships.

## Detailed notes

### Agent Interaction Guidelines (AIG)
- Framing: agents produce work in abundance, so value shifts to orchestrating input, context engineering and reviewing output; this needs "a new contract for human-computer interaction".
- Principles: (1) always disclose being an agent (badge in user menus); (2) inhabit the platform natively, using the same actions as human users (change status, link PRs); (3) instant, unobtrusive feedback when invoked ("Thinking" indicator); (4) be transparent about internal state, with inspectable reasoning, tool calls, prompts; (5) respect requests to disengage, re-engage only on a clear signal; (6) an agent cannot be held accountable: clear delegation, final responsibility stays with a human.
- Living document, shaped with the developer community.

### Delegation and visibility (user docs, "Agent platform")
- Interact by **delegating** (assign the issue to the agent) or **@mentioning** it. Third-party agents are installed by admins, scoped to selected teams; agents are not billable seats; they cannot sign in, use admin functions or manage users.
- **Agent guidance:** workspace-level and team-level markdown instructions (with history) passed to every agent, e.g. which repo to use, how to reference issues in commits, what review process to follow; team guidance wins over workspace guidance.
- **Tracking agents like teammates:** agent user pages; delegated issues still appear in the delegating human's "My issues"; custom views and Insights can filter/segment by **Delegate** to measure how much work goes to agents.

### Developer model (developer docs)
- Apps install with `actor=app`; optional scopes `app:assignable` (can be delegate) and `app:mentionable`. "Assigning an issue to your app now sets it as the delegate, not the assignee". Agents cannot be project members or leads.
- An **AgentSession** is created automatically on mention or delegation; state is derived from the agent's emitted activities, no manual state management. Agents should emit a `thought` within 10 seconds and build context from the session's `promptContext` (issue, comments, guidance). Admins can change or revoke team access at any time (webhook notifies the agent).

### Linear cloud coding agent
- Delegate a well-scoped issue to Linear; Linear Agent creates a coding session tied to the issue, runs Claude Code or Codex in a secure cloud environment, tests, and opens a **draft PR**. "Click on the session to steer or follow up with the agent, or let it run autonomously"; the human is notified when input is needed.
- **Intent detection:** direct requests (fix, implement, open PR) start coding; requests to investigate, research, plan or file a task are treated as scoping, not implementation.
- Teammates with repo access can follow, add context, steer and review the diff in Linear; review continues in Linear's Reviews tab with verification artifacts (screenshots/recordings). Review chores (address comments, rebase, lint, add tests) can also be delegated.
- Admin controls: enable per workspace or (Enterprise) per team; workspace-wide model choice; BYOK or linked Claude organization; **coding environments** per repo (runtimes, env vars, secrets available only at setup, prepare script, custom guidance, agent/model, sandbox size).
- **Agent automations (Loops):** run agent behaviors, including coding, whenever an issue arrives in Triage, optionally filtered by label/creator. Linear's internal favorite: when Triage Intelligence classifies a new triage issue as a bug, a Loop investigates and drafts a PR if called for.
- Guidance on writing well-scoped issues (outcome, pointers to code/patterns, what must not change) to reduce exploration and cost.

## Key quotes
1. "The value shifts to orchestrating input, context engineering, and reviewing output." (AIG intro)
2. "An agent can carry out tasks, but the final responsibility should always remain with a human." (AIG, "An agent cannot be held accountable")
3. "Assigning an issue to your app now sets it as the `delegate`, not the `assignee`—so humans maintain ownership while agents act on their behalf." (developer docs, Mention + assign scopes)
4. "Existing GitHub permissions and review requirements still determine what ships." (cloud coding agent, Overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | Agents as delegates on a shared human backlog is a new topic for our docs | New topic |

## Relevance to our framework
- **Ownership model for all three ways of working:** the **assignee (human, accountable) vs. delegate (agent, executing)** split is the cleanest pattern found for a shared backlog. Every factory work item should carry both fields, so autonomous runs never leave an item without an accountable human, and dashboards can slice by delegate.
- **Autonomous maintenance:** Loops on Triage (classify as bug -> investigate -> draft PR) is a concrete AMS intake lane that still ends in human-owned review.
- **Human working hours:** anyone with context can delegate from the ticket, steer the session, and review in the same tool; intent detection (scope vs. implement) is a useful guard against accidental autonomous coding.
- **Design principles:** AIG (disclose, native actions, instant ack, visible state, disengage, human accountability) is a ready checklist for how our factory's agents should behave in shared tools; the 10-second acknowledgement and state model are adoptable as requirements.
- **Guidance layering:** workspace + team guidance with history parallels our factory-as-code instructions; it shows non-engineering admins can own agent conventions.
