# Terminal multiplexers for parallel agents: Claude Squad (smtg-ai/claude-squad) and uzi (devflowinc/uzi) — tmux session + git worktree per agent, status by screen-scraping, auto-accept

> **Source record**
> - **ID:** S-584
> - **Author / org:** smtg-ai (Claude Squad); Devflow, Inc. (uzi)
> - **Type:** platform/repository (open-source CLIs; READMEs and source)
> - **Date:** Claude Squad last commit 2026-11-13; uzi last commit 2025-06-04 (dormant)
> - **URL:** https://github.com/smtg-ai/claude-squad (README, LICENSE.md, `session/instance.go`, `session/tmux/tmux.go`) ; https://github.com/devflowinc/uzi (README, LICENSE, uzi.yaml, `cmd/`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for both READMEs and licences; source read only for the status enum and prompt detection in Claude Squad. uzi whitepaper PDF not read.
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-494, which covers only Claude Squad's auth)
> - **Content policy:** notes only (Claude Squad is AGPL-3.0, uzi MIT; paraphrased)

## Summary
Two small open-source terminal tools show the minimum viable parallel-agent setup: **tmux for one terminal session per agent, git worktrees for one branch per agent, and a list view on top**. Claude Squad (AGPL-3.0, Go, actively maintained) manages Claude Code, Codex, Gemini, Aider and others in one TUI with preview and diff tabs, pause (worktree removed, branch kept) and resume, and a commit-and-push key. uzi (MIT, Go, last commit June 2025) adds per-agent dev servers on allocated ports, a `ls -w` status table with diff counts, `broadcast` to all agents, `run` a command in every worktree, and `checkpoint` to rebase an agent's work into the current branch. Both detect "needs input" by **scraping the terminal** for known prompt strings, and both offer an **auto-accept** mode (`cs -y`, `uzi auto`) that presses Enter on permission prompts.

## Detailed notes

### Claude Squad (`cs`)
- Highlights: background tasks (including yolo/auto-accept), manage all instances in one terminal window, review changes before applying, check out before pushing, each task in its own isolated git workspace.
- How it works (README): tmux for isolated terminal sessions, git worktrees for isolated codebases on separate branches, a TUI for navigation.
- Keys: `n`/`N` new session (with prompt), `D` kill, `↵/o` attach to reprompt, `ctrl-q` detach, `s` commit and push branch to GitHub, `c` checkout (commits and pauses the session), `r` resume, `tab` switches preview/diff.
- Profiles: named programs (`claude`, `codex`, `aider --model …`) chosen per new session; default program `claude`.
- Prerequisites: tmux and `gh`. Flag `-y/--autoyes` (experimental): all instances automatically accept prompts for Claude Code and Aider.
- Source: instance status enum is `Running`, `Ready` (waiting for user input), `Loading`, `Paused` (worktree removed, branch preserved). `HasUpdated()` compares tmux pane content between ticks and sets `hasPrompt` by searching the pane text for agent-specific prompt strings (for example Claude Code's permission-dialog wording).
- Licence AGPL-3.0; a CLA.md exists in the repo.

### uzi
- Features: multiple agents in parallel, automatic worktree management, tmux per agent, automatic dev-server setup with port management, real-time status and code-change monitoring, automatic handling of prompts and confirmations, checkpoint and merge.
- `uzi.yaml`: `devCommand` (with `$PORT`) and `portRange`; each worktree installs its own dependencies.
- `uzi prompt --agents claude:3,codex:2 "<task>"` starts five agents on the same task (a best-of-N by hand); `random` names.
- `uzi ls -w` prints AGENT, MODEL, STATUS, DIFF (+/−), ADDR (dev server URL), PROMPT, refreshing every second.
- `uzi auto` auto-presses Enter for trust prompts and continuation confirmations until interrupted.
- `uzi broadcast "<msg>"` sends to all agents; `uzi run "<cmd>"` runs in every agent session; `uzi checkpoint <agent> "<msg>"` commits and rebases that agent's worktree into the current branch; `uzi kill`, `uzi reset`.
- Maturity: no commits since 2025-06-04 in the clone; treat as a pattern reference, not a dependency.

## Key quotes
1. "Each task gets its own isolated git workspace, so no conflicts" (Claude Squad README, Highlights)
2. "[experimental] If enabled, all instances will automatically accept prompts for claude code & aider" (Claude Squad README, `--autoyes`)
3. "uzi auto automatically presses Enter to confirm all tool calls" (uzi README, Basic Workflow)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "Claude Squad, uzi" as orchestrators | Both are tmux + worktree TUIs/CLIs; Claude Squad active (AGPL-3.0), uzi dormant since June 2025 (MIT) | ✅ confirmed, with maturity caveat |
| "Each task in its own workspace, so no conflicts" | Worktrees isolate edits during work; conflicts still surface at merge (see S-600) | ⚠️ marketing simplification |

## Relevance to our framework
- **(a) Pattern:** the lowest layer every orchestrator shares: *worktree per session + a list showing state (running / waiting for you / paused) and diff size*. The anti-pattern is equally clear: status by screen-scraping prompt text, and "auto-yes" to clear the waiting state.
- **(b) Lightest adoption:** none needed beyond what `factory start` already does (the person's agent in the item's worktree). If the factory wants a "needs you" signal from a local session, take it from a structured source (the agent's own hook or session-state JSON, see S-589/S-590), not by scraping a terminal.
- **(c) Values:** shows *borrow proven parts* (tmux, git worktrees) at its thinnest. Auto-accept **fails *safe by structure*** and *autonomy inside bounds*: it removes the only checkpoint without adding a fixed limit; the factory must not ship or recommend it.
