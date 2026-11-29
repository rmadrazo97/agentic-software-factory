# Claude Code: "Run agents in parallel" and "Orchestrate teams of Claude Code sessions" (agent teams)

> **Source record**
> - **ID:** S-087
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** unknown (living docs; current as retrieved; agent teams marked experimental)
> - **URL:** https://code.claude.com/docs/en/agents ; https://code.claude.com/docs/en/agent-teams (read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for both pages. Linked pages (agent view, dynamic workflows, cross-session messaging, sub-agents) were not read beyond what these two pages say about them.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Anthropic's Claude Code docs define a taxonomy of ways to run several agents at once, organized by **who coordinates the work**: subagents (Claude delegates inside one conversation), agent view (the human dispatches background sessions and checks back), agent teams (a lead Claude session plans, assigns and supervises teammates through a shared task list and mailboxes), dynamic workflows (a script holds the plan), and Projects (one ongoing conversation that spawns cloud threads; see S-088). The agent-teams page details the coordination primitives (shared task list with dependencies and file-locked claiming, per-agent JSON mailboxes, lead-only team management, hooks as quality gates), how permissions flow from lead to teammates, and explicit trust rules: a message from another agent can never stand in for human approval. It is candid about limits (experimental, no resume, task status lag, file conflicts because teammates share one checkout).

## Detailed notes

### Five ways to run agents in parallel ("Run agents in parallel")
| Approach | Who coordinates | Notes |
|---|---|---|
| Subagents | Claude, inside one session | Side task in own context; returns a summary |
| Agent view (`claude agents`, research preview) | The human | Dispatch and monitor background sessions; "step in only when one needs you" |
| Agent teams (experimental, off by default) | A lead Claude session | Shared task list + inter-agent messaging |
| Projects (public beta, Pro/Max/Ultra) | Claude, in one ongoing conversation | Threads in cloud or on the user's machine via Remote Control; shows which need you |
| Dynamic workflows | A script | Many subagents, cross-checked results (audits, 500-file migrations) |
- Supporting tools: **worktrees** (separate checkout per session; agent-view sessions move into their own worktree before editing), **cross-session messaging** (sessions on this machine, another machine or the cloud can pass findings/status), `/batch` (split one change into 5-30 worktree-isolated subagents).
- Decision questions: who coordinates? do workers need to talk? do they touch the same files? (isolate with worktrees; agent teams do *not* isolate teammates, so partition by file ownership).
- Checking on work: `claude agents` (all sessions, state, which need input), `/tasks` (background items in current session; attach or stop), `/workflows`.
- Cloud scheduled tasks are listed as a different problem (a session on a schedule, not parallel work on your machine).

### Agent teams: architecture
- Components: **team lead** (the main session, fixed for its lifetime), **teammates** (separate Claude Code instances with their own context windows; lead's history does not carry over, only the spawn prompt), **task list** (pending / in progress / completed, with dependencies; blocked tasks are not self-claimed), **mailbox** (one JSON inbox file per agent under `~/.claude/teams/{team}/inboxes/`).
- Assignment: lead assigns explicitly, or teammates **self-claim** the next unassigned, unblocked task; claiming uses **file locking** to avoid races. Completing a task auto-unblocks dependents.
- Teammate roles can reuse **subagent definitions** (e.g., security-reviewer, test-runner), which constrain tools and model.
- The human can talk to any teammate directly (in-process panel or tmux/iTerm split panes), stop it, or toggle the task list.
- **Quality gates via hooks:** `TeammateIdle` (exit code 2 keeps the teammate working with feedback), `TaskCreated` and `TaskCompleted` (exit code 2 blocks creation/completion with feedback).
- Plan-first: teammates spawned while the lead is in plan mode must plan, then send a plan-approval request to the lead; by default Claude Code auto-approves it unless the human changed that teammate's mode, in which case the lead reviews.

### Permissions and trust between agents
- Teammates start with the lead's permission mode (including bypass mode if the lead runs with it); no per-teammate mode at spawn; you can cycle a running teammate's mode. Teammate permission prompts surface in the **lead session** for the human to approve.
- Messages from other agents are labeled as coming from another Claude session, not from the user. A teammate cannot approve a permission prompt or supply consent on the user's behalf, and a denied action cannot be relayed to another teammate to bypass the check. In auto mode a classifier treats relayed approval claims as untrusted and reviews inter-agent messages before delivery.

### Best practices and limitations
- Strongest use cases: parallel research and review, new modules with separate ownership, debugging with competing hypotheses, cross-layer changes (frontend/backend/tests). Not for sequential work or same-file edits; token cost is much higher.
- "Monitor and steer": letting a team run unattended for too long increases wasted effort.
- Limits: no session resumption for in-process teammates; task status can lag and block dependents; slow shutdown; one team per session; no nested teams; lead cannot be transferred; teammates cannot run background subagents.

## Key quotes
1. "They differ in how involved you stay, from steering each conversation yourself to letting Claude coordinate a group of workers" ("Run agents in parallel", intro)
2. "Task claiming uses file locking to prevent race conditions when multiple teammates try to claim the same task simultaneously." (agent teams, Assign and claim tasks)
3. "A teammate can't approve a permission prompt or supply consent on your behalf" (agent teams, Messages between agents)
4. "Letting a team run unattended for too long increases the risk of wasted effort." (agent teams, Monitor and steer)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | Multi-agent coordination modes for human+agent work are a new topic for our docs | New topic |

## Relevance to our framework
- **All three ways of working:** the "who coordinates?" axis (human dispatches vs. Claude leads vs. script holds the plan) is a clean way to classify our factory's run modes: human hours = agent view style; autonomous dev = lead/teams or workflows; AMS = scripted workflows or scheduled tasks.
- **Coordination primitives to reuse:** shared task list with dependencies and **locked claiming**, per-agent inboxes, and hooks that block task completion until gates pass are directly transferable to a factory work queue shared by autonomous runs and human-launched sessions.
- **Governance rule worth adopting verbatim:** agent-to-agent messages are data, never approvals; only a human (or the permission system) can approve. This matters when human sessions and autonomous runs can message each other.
- **Conflict avoidance:** the docs' own advice (worktree isolation, partition by file ownership) is the baseline our factory should enforce automatically when autonomous and human sessions touch the same repo.
