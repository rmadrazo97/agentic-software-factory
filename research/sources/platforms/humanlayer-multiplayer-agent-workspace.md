# HumanLayer: "The Multiplayer Coding Agent Workspace" (open-source core, docs, and the move to Factory)

> **Source record**
> - **ID:** S-085
> - **Author / org:** HumanLayer (Dex Horthy, Kyle Mistele and team); now part of Factory
> - **Type:** platform/repository (product page + Apache-2.0 monorepo with user docs + blog announcement)
> - **Date:** open-sourced 2026-10-23 (per HumanLayer blog listing; release 0.201.0 on 2026-11-02 says "HumanLayer core is open source"); "HumanLayer is joining Factory" post 2026-11-04; latest release read 0.203.0 (2026-11-22)
> - **URL:** https://humanlayer.com/ ; repo https://github.com/humanlayer/humanlayer (docs in `apps/docs/`, published at https://docs.humanlayer.com) ; announcement https://www.humanlayer.dev/blog/humanlayer-joins-factory
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README; docs pages on tasks, workspace model, workflow phases, skills/workflows reference sections on checkpoints and auto-advance, automation sessions, Slack and Linear integration; release notes 0.201–0.203). Homepage and Factory announcement read through a fetch summary (🟡 for those two pages: exact wording only where quoted). Not read: the "Open sourcing HumanLayer" post itself, the AI Engineer "Why Software Factories Fail" talk.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only. The repo (including `apps/docs`) is Apache-2.0, but this record paraphrases; marketing pages are copyrighted.

## Summary
HumanLayer (from the team that coined "context engineering" and the Research-Plan-Implement workflow) is a "multiplayer" workspace where a team runs coding agents (Claude Code, Codex, OpenCode, Pi) on their own machines or remote daemons and steers them from one shared place. Its unit of work is a **task**: a group of related agent sessions plus shared, versioned artifacts (research, design, outline, plan) that humans and agents comment on inline. The workflow inserts explicit **human checkpoints** between phases (questions, research, design, structure, plan, implement), with optional **auto-advance** for some transitions only. An `automation run` CLI lets CI or cron start a session that is visible and steerable in the same cloud UI as interactive work. In November 2026 HumanLayer joined Factory; the hosted cloud is being shut down and the core is open source for self-hosting, while "multiplayer tasks/workstreams, in-app collaboration on docs and plans, and live session diff streaming" are to move into Factory.

## Detailed notes

### Positioning (homepage, via fetch summary)
- "Multiplayer Coding Agent IDE + Cloud": brings agent sessions, plan artifacts and code diffs together for team review. Composable pieces for "software factory" builders: bring your own compute, dev environment and agent harness.
- Tasks are shared with the org; task creation takes an inline description or a Linear/Jira ticket ID. Workflow choices: RPI, RPI Outline, PRD-oriented, Oneshot, Freeform.
- Design review: humans and agents comment inline on design docs in real time; comments and resolutions feed back to the agents ("the doc acts as the interface to the code").
- Local daemons on laptops; cloud/remote daemons for long-running work; everything syncs through the HumanLayer API so the same UI works on web, desktop and mobile; agents keep running after the laptop closes.
- Pricing seen: Starter free (up to 3 members, 200 sessions/month), Pro $100/user/month (BYOK, remote daemons, real-time artifact collaboration), Enterprise custom. Note: the homepage FAQ still said "not yet" open source, which the repo and release notes contradict (page likely stale).

### Architecture (README)
- Monorepo: desktop apps (Electron/Tauri), a **daemon** that runs agent sessions on a host, CLI, API, an Electric (Postgres sync) auth proxy, admin web app, plugins that **mirror Claude Code / OpenCode / Pi sessions into HumanLayer**, built-in skills, RPI skills and a Linear CLI.
- Self-hosting is documented as a skill (`.claude/skills/self-host-humanlayer/`) with reference Pulumi stacks: "a reference, not a supported install".

### Task model (docs: "How HumanLayer tasks work")
- A task = related sessions + shared task files + one place for comments/review + a history that "can continue across agents and workstations".
- A session is one conversation with one agent (own model, working dir, messages, run state). Separate sessions per phase (research, design, implementation, review) share one task. You can "ask another person or agent to continue the same work".
- Access is shared at task level: teammates see related work; editors can add sessions and update files; reviewers comment on synced docs; **agents read that feedback in later work**.
- Task files live in `.humanlayer/tasks/<task-slug>/`, sync to the cloud when the agent reads/writes them with its file tools, and download to another workstation that runs the task. Markdown/text/JSON stored as text artifacts; others via object storage.
- Workspace config: shared `.humanlayer/workspace.json` (team) + `workspace.local.json` (per machine) merged into an effective config; supports multi-repo workspaces with one primary repo; worktrees created "Now / Later / Never".

### Workflow phases and checkpoints (docs: "How workflow phases fit together"; reference)
- Rationale: agents write code faster than people can review it, so the delay moves to review; planning moves key choices to short documents that are cheaper to correct than large PRs. "Use the shortest path that controls the main risk" (Oneshot for small clear changes).
- Research records current state (no design); design records desired state; PRD-oriented work splits product (PRD) and technical design (TDD: system design then program design) to give two review points; a **structure outline** splits work into vertical slices, each ending in something a person can run or query.
- Checkpoints "keep decisions with the user": a design discussion keeps each choice open until the user answers; PRD needs approval; TDD needs separate approval of system and program design; outline feedback changes the outline but does not start implementation; normal implementation waits for manual review after each phase's checks pass.
- **Auto-advance** exists only for low-risk transitions (questions to research, research to design/PRD, worktree setup to implementation, implementation to PR). It explicitly does *not* cover design to outline, PRD to TDD, TDD to outline, or outline to implementation: those always wait for a human. Each auto-advance transition turns itself off after running. Users can also ask for several phases at once ("just do all the phases, committing as you go, and I'll check it at the end").

### Scheduled / event-driven runs in the same UI (docs: "Run HumanLayer Sessions in Automations")
- `humanlayer automation run` runs one cloud-visible session from CI, cron or a script, with a personal access token. The CLI starts an **ephemeral daemon** inside the job, which launches the agent "with permission prompts bypassed" in the job's checkout and streams events to HumanLayer Cloud.
- Humans can watch the run live and **send follow-up messages while it is alive**; default shutdown is 2 minutes after last activity, and each interaction resets the timer.
- Each automation reuses one task (`--ensure-task`), so all its runs accumulate as sessions under one task: a readable history of the recurring agent. The team uses this for its own recurring agents, e.g. a scheduled agent that migrates one API procedure per day and opens a PR.

### Integrations
- **Linear**: create tasks from issues; HumanLayer recognizes 18 Linear workflow states (`ready-for-X`, `X-in-progress`, `X-in-review` for questions, research, design, structure, plan, dev). With Linear auto-advance on, starting a phase moves the issue to "in progress" and writing the artifact moves it to "in review"; moving the issue to the next "ready" state is the human handoff. A Linear CLI creates the columns (`ensure-columns --use-rpi-defaults`).
- **Slack**: admin-defined "notification automations" post selected artifact events (design discussion/PRD/TDD/outline created, comment created) to a channel, filterable by artifact owner.
- GitHub and Jira: create tasks from issues/tickets.

### Recent changes (release notes)
- 0.203.0 (2026-11-22): new-org creation now explains that HumanLayer Cloud is shutting down as HumanLayer joins Factory, pointing to self-hosting; approval cards collapse long commands so Approve/Deny stay on screen; any online host can continue a directory task (not locked to the last host); security fix so the Linear token only goes to Linear's upload host.
- 0.201.0 (2026-11-02): core open-sourced (desktop, daemon, CLI, web UI, API, plugins).

### Joining Factory (blog, 2026-11-04, via fetch summary)
- Shared priorities named include flexible, composable tools and "multiplayer and shift-left experiences for planning and collaborating on the work agents do". Hosted platform stays up for at least 30 days; users can export, migrate to Factory, or self-host; recent payments refunded.

## Key quotes
1. "Bring agent sessions, plan artifacts, and code diffs together so your team can collaborate and ship." (homepage)
2. "Coding agents can write code faster than a person can review it. This speed moves the main delay from implementation to review." (docs, workflow phases)
3. "These checkpoints separate drafting from approval. The agent can propose a choice, but the user owns the decision." (docs, workflow phases)
4. "Multiplayer and shift-left experiences for planning and collaborating on the work agents do" (blog, HumanLayer joins Factory)
5. "Agents keep working even if you close your laptop." (homepage)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-002: Dex Horthy is the former CEO/co-founder of HumanLayer, which joined Factory shortly before the talk | Announcement dated 2026-11-04, signed by Dex and Kyle; release notes confirm HumanLayer Cloud is shutting down as HumanLayer joins Factory | ✅ confirmed |
| Otherwise | Multiplayer human+agent workspace design is a new topic for our docs | New topic |

## Relevance to our framework
- **Human working hours:** the clearest model of a human-steered, team-shared agent workspace: task = sessions + artifacts + comments, where review comments become agent input. Pattern to adopt: make the **plan/design artifact the shared interface** between humans and agents, not the chat transcript.
- **Autonomous development:** phase-gated autonomy with an explicit list of transitions that may auto-advance and those that must wait for a human (product and design decisions, outline-to-implementation). This is a concrete, configurable "autonomy matrix" per lifecycle edge.
- **Autonomous maintenance / scheduled runs:** `automation run` shows how scheduled or CI runs can live in the *same* task/session model as human sessions, stay steerable while alive, and keep a per-automation history. Our factory should give autonomous runs the same visibility and "join the session" affordance as human sessions.
- **Ticket states as the handoff protocol:** the Linear state convention (`ready-for-X` set by a human, `X-in-review` set by the agent) is a cheap, tool-native way to route work between autonomous queues and humans.
- Market signal: the standalone multiplayer workspace was absorbed by a factory vendor (Factory) within weeks of open-sourcing, suggesting "multiplayer" is becoming a feature of factories rather than a separate product.
