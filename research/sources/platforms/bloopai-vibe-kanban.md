# Vibe Kanban (BloopAI/vibe-kanban): kanban board for planning and reviewing coding-agent work, and its shutdown

> **Source record**
> - **ID:** S-086
> - **Author / org:** bloop (BloopAI; Louis Knight-Webb, Gabriel and team)
> - **Type:** platform/repository (open-source app + docs + shutdown announcement)
> - **Date:** shutdown announcement 2026-04-10; README and docs current as retrieved
> - **URL:** https://github.com/BloopAI/vibe-kanban ; docs https://vibekanban.com/docs (index https://vibekanban.com/docs/llms.txt) ; announcement https://www.vibekanban.com/blog/shutdown
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for README, LICENSE header, docs pages "Issue Management", "Issues" (cloud), "Agent Profiles & Configuration", "Vibe Kanban MCP Server". 🟡 the shutdown post was read through a fetch summary. GitHub API metadata (stars, activity) was blocked from this environment.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (code is Apache-2.0; docs and blog treated as copyrighted)

## Summary
Vibe Kanban is an open-source (Apache-2.0) local app built on the premise that engineers now spend most of their time **planning and reviewing** coding agents. Work is planned as kanban issues (privately or with a team); an issue becomes the agent's prompt when a **workspace** (branch + terminal + dev server) is created for it; humans review diffs with inline comments that go straight back to the agent, preview the app, and open/merge PRs. It supports 10+ agents (Claude Code, Codex, Gemini CLI, Copilot, Amp, Cursor, OpenCode, Droid, Qwen Code, CCR) and exposes its board to agents through an MCP server. Autonomy is set per **agent profile** (planning mode, permission prompts, sandbox and approval levels). In April 2026 bloop announced it was shutting down: hosted team features (issues, comments, projects, organisations) were discontinued after 30 days, and the project continues as a community-maintained, fully local open-source tool with an optional self-hosted "cloud" for teams.

## Detailed notes

### Product model (README)
- Premise: the most impactful way to ship more is to get faster at planning and review.
- Plan with kanban issues; run agents in isolated workspaces (branch, terminal, dev server); review diffs and leave inline comments sent directly to the agent; built-in browser preview with devtools/inspect; switch between 10+ agents; create PRs with AI-written descriptions and merge.
- Runs via `npx vibe-kanban`; remote access through tunnels (with host allow-listing against DNS rebinding) and "Open in VS Code" over SSH.

### Shared board for humans and agents (docs)
- Team features need a **self-hosted Vibe Kanban Cloud** server (the hosted cloud is gone): organisations, members, projects, issues, kanban/list views, real-time collaboration.
- An issue is "the fundamental unit of work" and **becomes the prompt** the agent receives when a workspace is created; docs coach writing specific titles/descriptions for that reason.
- Issues have status columns (To do, In progress = "an agent or person is actively working on this", In review = "done and waiting for your review", Done; Backlog/Cancelled hidden), priority, multiple human assignees, tags, simple IDs, and sub-issues for breaking large features into "agent-sized" tasks. Team vs Personal tabs filter to all issues vs mine.
- "Create with workspace" toggle starts an agent workspace immediately on issue creation.
- **MCP server** (local only): agents (inside or outside Vibe Kanban) can list organisations/members/projects, list/create/get/update issues (incl. status, priority, parent), and manage workspaces/sessions. So agents can read and write the same board humans use, e.g. a planning agent creating sub-issues.

### Autonomy and approval settings (docs: Agent Profiles)
- Reusable per-agent configurations (e.g. PRODUCTION, DEVELOPMENT) switchable when starting an attempt or follow-up.
- Knobs: planning mode (agent plans first, human reviews/approves before implementation); permission prompts (can be skipped with `dangerously_skip_permissions` for "fully autonomous operation"); Codex sandbox modes (read-only, workspace-write, danger-full-access); Codex approval levels (untrusted = ask before every action, on-failure, on-request, never); reasoning effort; Claude Code Router for parallel instances.
- Suggested profiles: fast iteration (no planning, faster model), complex tasks (planning on), autonomous work (skip prompts, "use with caution"), code review (approvals on for all changes).

### Shutdown (announcement, 2026-04-10, fetch summary)
- bloop is closing: thousands of daily users, mostly free; the team could not find a business model it was excited about.
- Claims Vibe Kanban was first with multi-agent support, diff commenting, live preview, click-to-edit and remote access, several now standard elsewhere.
- Remote services (kanban issues, comments, projects, organisations) discontinued 30 days after; local workspaces keep working; moves to fully local architecture; open source and community maintained; data export added.

## Key quotes
1. "In a world where software engineers spend most of their time planning and reviewing coding agents, the most impactful way to ship more is to get faster at planning and review." (README, Overview)
2. "Your issue description becomes the prompt your coding agent receives." (docs, Issue Management)
3. "we couldn't find a business model that we could get excited about." (shutdown announcement)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | Shared human/agent kanban tooling is a new topic for our docs | New topic |

## Relevance to our framework
- **Human working hours:** shows the minimal "agent-first individual contributor" loop: issue -> isolated workspace -> diff review with inline comments -> PR. The issue-as-prompt convention means backlog hygiene directly drives agent quality, which matters if PMs/designers write the tickets.
- **Shared backlog for humans and agents:** one board where a column means "an agent or person is working on this", plus an MCP server so agents manipulate the same board. Pattern: expose the factory's backlog to agents as tools, not just to humans as UI.
- **Autonomy levels:** per-profile approval levels (untrusted / on-failure / on-request / never) and planning-mode toggles are a practical vocabulary for configuring autonomy per lane (autonomous dev vs. human-driven sessions).
- **Caution (market):** a popular open-source local orchestrator could not sustain a business and dropped its hosted team layer. Together with Crystal's deprecation (Feb 2026, replaced by Nimbalyst, per its README) and HumanLayer's absorption into Factory (S-085), standalone parallel-agent managers look like a consolidating category. Our framework should not depend on one of them as a core component.
