# Sculptor (imbue-ai/sculptor): desktop app for parallel coding agents — workspaces as git worktrees, agent tabs, PR status, the CI Babysitter, and why Imbue dropped per-agent Docker containers

> **Source record**
> - **ID:** S-582
> - **Author / org:** Imbue, Inc.
> - **Type:** platform/repository (open-source app; README and in-repo help docs)
> - **Date:** living repo; last commit read 2026-11-30 (`docs/help/*`, `docs/history.md`, `docs/competitors.md`)
> - **URL:** https://github.com/imbue-ai/sculptor (README, LICENSE.md, docs/help/workspaces.md, agents.md, changes.md, pull_requests.md, ci_babysitter.md, skills.md, experimental/container_backend.md, docs/history.md, docs/competitors.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the files named above (shallow git clone). Not read: chat, terminal, settings, extensions, jj and integrated-harness pages in full; the `docs/specs/` folder.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (code is MIT; docs paraphrased)

## Summary
Sculptor is Imbue's open-source (MIT) desktop app (macOS Apple Silicon, Linux) for running coding agents in parallel, labelled an "experimental research preview". A **workspace** is an isolated working copy of one repo on its own branch, by default a **git worktree**; inside a workspace you can open several **agent tabs** that share the same files. It tracks each workspace's pull request (open/merged/closed, approvals, unresolved comments, CI) and ships an experimental **CI Babysitter** that spawns a dedicated agent to fix red CI or merge conflicts on your open PRs, with a retry cap, and never merges. The history doc is notable evidence: Imbue **moved away from one Docker container per agent**, because users found it confusing, it blocked agents from inspecting each other's work, and Docker Desktop on macOS hurt performance; they now suggest running the whole backend in a container or VM instead.

## Detailed notes

### Model: workspaces and agents
- Workspace = isolated working copy of one repository on its own branch; the user's current branch and uncommitted work are never touched. Default mode is a git worktree (branch lives in the user's repo, so it can be checked out or pushed directly). Experimental alternatives: a full **clone** (own history and remotes) and **in-place** (agent works in the original repo). jj repos get jj workspaces.
- Top bar shows `repo › branch → target-branch`, a change summary and the PR button. Branch names follow a pattern (`<user>/<slug>` by default); target branch defaults to the repo default branch and can be changed per workspace. Branch cleanup on workspace delete: never / only when safe / always.
- Per-repo setup command (e.g. `npm install`) runs at workspace creation; env vars from `~/.sculptor/.env` and a per-repo `.sculptor/.env`. Workspaces live under `~/.sculptor/workspaces/`.
- Several agents per workspace, each its own tab with its own conversation; all share the working copy. Docs give the use cases (one implements, one tests; backend vs frontend; refactor plus reviewer) and the warning that simultaneous edits to the same file conflict, so divide work by area or stagger it.

### Review, commit, PR
- Files panel: Browse, Changes (cumulative uncommitted diff since last commit), Commits. Nothing is committed until the user clicks Commit; the agent writes the commit message (prompt editable). Commit does not push.
- Create PR pushes the branch and opens a GitHub PR via `gh`. The PR button then shows status inline and refreshes itself: open/merged/closed, review approvals and unresolved comments, CI/check status. The PR-creation prompt is editable.

### CI Babysitter (experimental, off by default)
- Watches the user's open PRs (polls GitHub roughly every 30 s via `gh`). On a **failed pipeline** it asks an agent to find the root cause, fix, commit and push; on a **merge conflict** it asks an agent to rebase, resolve and force-push.
- Waits for a quiet moment: never interrupts a workspace whose agent is busy **or waiting on the user**; a failure that lands then is skipped and re-arms on the next push.
- Spawns its own agent tab ("CI Babysitter") in the workspace, reused across retries, surviving restarts.
- **Retry cap** per PR, default 3, range 1–10; resets when the pipeline next passes. Fires only on a new failing run (no double fire). Retires when the PR is merged or closed. Per-workspace pause/resume switch.
- **Never merges or closes a PR.** Runs only while the local app is open; shares the user's personal GitHub API rate limit (polling slows when budget is low). Editable prompts for both cases.

### Skills and harnesses
- Bundled `sculptor-workflow` skills: spec → mock → architect → plan → build → review, each its own agent tab producing a durable on-disk artifact the next stage reads; `setup-repo` writes `.sculptor/code.md`, `testing.md`, `docs.md` for the other skills; `fix-bug` is a reproduce-then-TDD skill.
- Integrated harnesses: Claude Code and the Pi agent; any terminal-based agent can also be run. For Claude, Sculptor adds system-prompt text asking it to prefer Sculptor's replacement tools "because calling them raises a notification that is more likely to reach you", and to record which tasks block which (drawing a dependency graph).

### Isolation history (docs/history.md)
- Earlier versions ran each agent in its own Docker container. Reasons given for dropping it: isolation costs flexibility (letting agents inspect each other's work proved powerful), most users found the extra isolation confusing, running the entire application in a container or VM is easier and "equivalent", and relying on Docker Desktop on macOS was the wrong choice. The current experimental "custom backend command" runs the backend in Docker, over SSH or in a VM; the UI connects to the URL it prints.

### Positioning (docs/competitors.md)
- Fully local; self-host for remote access. Framed as an open-source alternative to Claude Code Desktop, Codex Desktop, Cursor, Antigravity, Conductor, Factory and Devin, and differentiated from other OSS tools (OpenCode, T3Code, Mux, Superset, Warp) by "defaults for teams". README admits it is "not truly open source until the community is involved" (no large external contributions yet).

## Key quotes
1. "Sculptor is actively under development and should be treated as an experimental research preview." (README)
2. "the babysitter never merges or closes a PR itself." (ci_babysitter.md, What it does)
3. "We've found it very powerful to allow agents to inspect each other's work, and per-agent isolation gets in the way of that." (history.md)
4. "We've found it easier — and equivalent — to run the entire application in a container or VM instead of each agent." (history.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: "The factory should fix its own conflicts, CI failures and review comments before anything reaches a person" [S-076] | Sculptor's CI Babysitter does exactly this for red CI and merge conflicts, capped at 1–10 retries, never merging | ✅ confirmed (another independent implementation) |
| Brief lists "Crystal/Nimbalyst, Sculptor (Imbue)" as orchestrators | Sculptor is an MIT desktop app, research preview, still actively committed (2026-11-30) | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** a *babysitter loop* per PR (watch CI and mergeability → spawn a fix agent in the same workspace → retry cap → stop and leave it red for a human, never merge), gated on "is a human or agent busy here?". Also: workspace = worktree + PR status pill, with several agents sharing one workspace by design.
- **(b) Lightest adoption:** the factory already owns gates and `maxOpenPRs`; add a server-side "fix-up" step for a `session` PR (CI red or conflict) that is skipped while the person's session is active and capped at N attempts, then lands in the one human queue. No desktop app: the person keeps their tool (`factory start` opens it in the item's worktree).
- **(c) Values:** serves *protect human attention* (only unfixable PRs reach a person) and *autonomy inside bounds* (retry cap, no merge). The history note matters for *safe by structure*: Imbue chose usability over per-agent containers for an attended desktop tool; for the factory's unattended lanes the sandbox stays the boundary, but for lane C (human hours, own machine) worktree-only isolation is what practitioners accept.
