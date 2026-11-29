# Conductor (conductor.build): parallel coding agents in isolated workspaces, Conductor Cloud multiplayer, API and routines

> **Source record**
> - **ID:** S-091
> - **Author / org:** Conductor (conductor.build; company details not verified)
> - **Type:** platform (Mac app + cloud service; product documentation)
> - **Date:** unknown (living docs, current as retrieved)
> - **URL:** https://www.conductor.build/docs (full docs dump: https://www.conductor.build/llms-full.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the full docs dump was downloaded; read closely were Introduction line, Parallel agents, Agent modes, From issue to PR, Multiplayer, What is Conductor Cloud, Security and permissions, Conductor API (including routines) and Conductor for Slack. Not read: setup, Cloud Computer details, checks, scripts, managed settings, pricing.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Conductor is a Mac app that runs many coding agents (Claude Code, Codex, Cursor, OpenCode) in parallel, each in an isolated **workspace** (own branch/worktree, terminal, diff, checks, PR path). Its docs give a crisp rule for parallelism: separate workspaces when work should land independently, several agents in one workspace when they must share a branch (implement + review + fix tests). **Conductor Cloud** moves workspaces into per-workspace cloud sandboxes built from an org-wide "Cloud Computer", and makes them **multiplayer**: the team's workspaces and chats are shared, with presence, live transcripts, following, and explicit **handoff via "Reassign to"**. An API (beta) and webhook-triggered **routines** let bots and external systems start agent work in the same shared space.

## Detailed notes

### Parallel agents (concepts)
- Decision rule: multiple **workspaces** for independent features, separately shippable fixes, one-per-issue fan-out (GitHub/Linear), throwaway experiments, separate app processes. Multiple **agents in one workspace** for implement-while-another-reviews, test repair after code changes, frontend+backend that land together, comparing approaches, multi-agent review of one branch. Tradeoff: same-workspace agents can edit the same files.
- From issue to PR: create workspace from a GitHub or Linear issue (inherits context) -> Plan Mode for broad/ambiguous issues (human approves or gives feedback) -> implement and test in the workspace -> human reviews diff (Diff Viewer), sends review comments to the agent -> Checks tab tracks git status, CI, deployments, comments, todos -> agent drafts the PR -> merge when checks pass, comments resolved, todos done -> archive.

### Autonomy controls (Agent modes; Security)
- Session-level controls: Plan Mode (plan before edits, human approves), Fast Mode, reasoning level, Codex "goals" (standing objective pursued across turns with pause/resume and token budget; local only).
- Durable guidance belongs in repo settings or checked-in files (`AGENTS.md`, `CLAUDE.md`, skills), not in modes.
- Local workspaces: agents act with the user's account permissions; some tool calls can require approval (shell, file changes, MCP, web fetch). Cloud workspaces: isolated Linux sandboxes (hosted by Vercel per the docs) with the workspace's env vars and secrets; with permissions enabled, cloud agents can act on the local machine.

### Conductor Cloud and multiplayer
- Concepts: **Organization** (people, repos, workspaces, shared settings), **Cloud Computer** (one shared org environment: repos, env vars, secrets, software; rebuilt explicitly; new workspaces start from the latest successful build, existing ones keep theirs), **Cloud workspace** (sandbox for one repo+branch). Agents keep working after the Mac closes, until the sandbox sleeps.
- Local vs. cloud: local workspaces are private to your app; cloud workspaces are shared with the organization. Same chat/diff/git/terminal/PR flow in both.
- **Multiplayer:** Home shows the org's workspaces filtered by person/project; presence dots; open a teammate's workspace and chat, with live transcript updates and typing indicators for everyone; add another chat as a separate agent thread on the same files; **Follow** a workspace assigned to someone else; **Reassign to** hands a workspace to a teammate (followers keep following); deep links for any org member.

### API, routines and Slack
- Conductor API (beta): create workspaces and sessions, send prompts, read transcripts, check agent status (idle/working/errored), cancel turns, sleep/archive workspaces, and **query transcripts of accessible workspaces with read-only SQL**. Also exposed as an MCP server, so other agents can drive Conductor.
- **Routines:** saved prompts run in a fresh workspace each time a webhook receives a JSON POST (body attached to the prompt); existing routines can also have cron or GitHub triggers. Routines belong to their creator and run with that user's Git and agent credentials; the webhook URL is the only credential (rotate if leaked).
- Conductor for Slack: connects Slack's MCP server to cloud workspaces so agents can search/read/post in Slack "as you, with your Slack permissions".

## Key quotes
1. "Use multiple workspaces when tasks should land independently. Use multiple agents in one workspace when the work shares the same branch, code state, and context." (Parallel agents)
2. "Workspaces in a Cloud organization are shared with the team. Members can open the same workspaces and chats, see who's active, and continue each other's work." (Multiplayer)
3. "Right-click the workspace and choose **Reassign to** to make a teammate responsible for it." (Multiplayer, Hand off a workspace)
4. "Routines belong to the user who created them and run with that user's Git and agent credentials." (API, Routines)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | Parallel-agent workspace managers and multiplayer handoff are a new topic for our docs | New topic |

## Relevance to our framework
- **Human working hours:** the workspace-per-independent-change rule and the "one workspace, several agents" pattern for implement/review/test are directly usable guidance for employees orchestrating their own agents.
- **Handoff and shared visibility:** org-shared workspaces with presence, follow and **reassign** give a concrete handoff primitive (ownership moves, context and transcript stay). Our factory needs the same for passing work between a human session and the autonomous queue (and back).
- **Autonomous runs in the same space:** webhook/cron/GitHub routines and an API mean bots and schedules create workspaces next to human ones. Note the identity choice: routines run with the **creator's** credentials, which blurs accountability for autonomous work; our factory should prefer a dedicated agent identity plus a named accountable human (compare the delegate model in S-089).
- **Environment governance:** one org-wide, explicitly rebuilt "Cloud Computer" image for all agent sandboxes is a simple, auditable pattern for consistent environments across human-started and autonomous runs.
- **Observability:** SQL over agent transcripts is a cheap way to audit what agents and humans asked for across the org.
