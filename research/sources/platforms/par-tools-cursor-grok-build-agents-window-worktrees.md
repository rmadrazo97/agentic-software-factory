# Cursor, now documented as "Grok Build" on docs.grok.com: the Agents Window (multi-workspace agents, local ↔ cloud handoff, `/in-cloud`, `/autopilot`), worktrees (`.cursor/worktrees.json`, 25-worktree cap), and multi-agent coding

> **Source record**
> - **ID:** S-594
> - **Author / org:** Cursor (Anysphere), documentation now served by SpaceXSI (xAI) at docs.grok.com
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30
> - **URL:** https://cursor.com/llms.txt (HTTP 308 redirect to https://docs.grok.com/llms.txt, observed 2026-11-30) ; https://docs.grok.com/build/agents-window/configuration/worktrees.md ; https://docs.grok.com/build/agents-window/agent/agents-window.md ; https://docs.grok.com/build/agents-window/help/ai-features/multi-agent.md ; https://docs.grok.com/build/agents-window/help/ai-features/background-agents.md
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the four pages. We did not find or read an announcement explaining the rebrand or the corporate relationship; we record only what the redirect and the docs show.
> - **Cited in:** —
> - **Agenda:** Q34 (complements S-038 Cursor Cloud Agents)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
On 2026-11-30, `cursor.com/llms.txt` and `cursor.com/docs` redirect (HTTP 308) to docs.grok.com, where the product is called **Grok Build** while keeping Cursor names in places (`.cursor/worktrees.json`, `cursor.worktreeMaxCount`, `@Cursor` in Slack/Linear, cursor.com/agents, "Legacy Grok Build plans", "I have more than one Cursor account"). The **Agents Window** is its agent-first workspace: agents across repos and environments (local machine, cloud, remote SSH), a diffs view with PR management, parallel cloud agents followed from phone/web/Slack/GitHub/Linear, **local ↔ cloud handoff** ("move an agent from the cloud to your machine to iterate quickly, then back to the cloud"), `/in-cloud` to hand a task to a cloud subagent, and `/autopilot` for a pull request. **Worktrees** isolate local agents; `.cursor/worktrees.json` holds setup commands (`setup-worktree`, OS-specific variants, `$ROOT_WORKTREE_PATH`), and a machine-wide cleanup keeps at most **25 worktrees** by default. Cloud agents run each task on a dedicated VM and attach videos, screenshots and logs to the PR as proof.

## Detailed notes

### Rebrand evidence
- `curl -I https://cursor.com/llms.txt` → `308`, `location: https://docs.grok.com/llms.txt`; same for `/docs`. The index header reads "SpaceXSI Docs … (xAI) developer documentation". Build docs mix "Grok Build" and Cursor identifiers.

### Agents Window
- Opened from the editor (`Open Agents Window`); switch back with `Open IDE`; both remain supported. Available to every user by default, including Enterprise.
- Only in the Agents Window: multi-workspace, diffs view (review, commit, manage PRs), parallel cloud agents, local and cloud handoff, cloud subagents (`/in-cloud`, `/autopilot` on a PR: long-running work on its own VM and branch), UI-native worktrees.

### Multi-agent coding page
- Subagents run in their own context and return a result; built-in research, shell and browser subagents; custom ones.
- `/multitask` runs async subagents in parallel; from a plan, **Build in Parallel** runs independent steps at once while keeping dependent steps ordered.
- Manage many agents: hand long tasks to the cloud, pull changes back locally to edit; pin long-running chats; artifacts (screenshots, demo videos) let you review "without stepping through every line of the diff".

### Worktrees
- Each task gets its own files, dependencies and changes; main checkout untouched; review in the Agents Window, then keep working there, commit/PR from it, or bring the result back. In the IDE, "Worktree Skills" commands are used instead.
- `.cursor/worktrees.json` looked up in the worktree path then the project root; keys `setup-worktree-unix`, `setup-worktree-windows`, `setup-worktree`; arrays of commands or a script path; examples copy `.env` from `$ROOT_WORKTREE_PATH`, run `npm ci`, migrations. Advises against symlinking dependencies; suggests fast package managers.
- Cleanup: `cursor.worktreeCleanupIntervalHours` (example 6) and `cursor.worktreeMaxCount` (default 25 per machine across all workspaces). Terminal UI worktrees live under `~/.grok/worktrees/<repo>/<name>`.

### Background (cloud) agents
- Each runs on its own VM with repo, dependencies, secrets and network access; sandboxed from the local machine; secret redaction, network policies, credential management; agents test their work and attach videos, screenshots and logs to the PR; you can take over the remote desktop. Start from the app (Cloud), cursor.com/agents, `@Cursor` in Slack/Linear/GitHub, or Automations.

## Key quotes
1. "move an agent from the cloud to your machine to iterate quickly, then back to the cloud so it keeps working on its own." (Agents Window, Local and cloud handoff)
2. "The default cap is 25 worktrees per machine, and all workspaces contribute toward the same limit." (Worktrees cleanup)
3. "As you switch between agents, artifacts like screenshots and demo videos help you review an agent's work" (Multi-agent coding)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-038: Cursor "Background Agents" renamed Cloud Agents | Still Cloud Agents, now documented under Grok Build at docs.grok.com | ⚠️ product docs moved and rebranded since S-038 |
| Brief: "Cursor background agents" with best-of-N | Parallel cloud agents and handoff documented; we found no best-of-N/multi-model compare in the pages read | ❌ best-of-N not in the pages read |

## Relevance to our framework
- **(a) Pattern:** *two-way local ↔ cloud handoff* of one agent task, a per-repo worktree setup file, and a machine-wide worktree cap; PR artifacts (video, screenshots, logs) as review evidence.
- **(b) Lightest adoption:** nothing to build; a person using Cursor/Grok Build reaches the factory via the MCP door. Borrow the setup-file idea only if a client asks: the factory already builds images from `devcontainer.json`, which is the vendor-neutral equivalent of `.cursor/worktrees.json`.
- **(c) Values:** the silent rebrand and docs move is direct evidence for *seams, not vendors*: an editor vendor's identity, docs and plans can change within months; the factory must name capabilities (`harness: {type, version}`), never products. Artifacts-as-proof match *protect human attention*.
