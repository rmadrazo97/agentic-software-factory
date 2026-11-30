# Claude Code docs: "Claude Code on the web" — moving sessions between terminal and cloud (`--cloud`, `--teleport`, Continue in cloud), Remote Control, and auto-fix pull requests

> **Source record**
> - **ID:** S-591
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30
> - **URL:** https://code.claude.com/docs/en/claude-code-on-the-web (read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read in full were "Move tasks between terminal and cloud" (start, follow-ups, teleport and its requirements), "Auto-fix pull requests" and "Limitations"; other sections (environments, GitHub auth, permission modes, review, sharing, security) read by heading only. The Remote Control page itself was not read.
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-088 and S-346, which cover cloud scheduled tasks/Projects and sandboxing)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
This page documents how one person moves a single piece of work between **attended** and **unattended** modes in Claude Code. `claude --cloud "<task>"` starts an unattended cloud session that clones the current GitHub branch (push first), and keeps running with the laptop closed, watchable from the mobile app. `claude --teleport` (or `/teleport`, or `t` in `/tasks`) pulls a cloud session into the terminal — conversation plus branch — when you want to take over; it requires a clean git state, the same repo (not a fork), a pushed branch and the same claude.ai account. The CLI handoff is **one-way** (cloud → terminal); the Desktop app's "Continue in cloud" goes the other way, and Remote Control lets you steer a local session from phone or browser. **Auto-fix** subscribes a cloud session to a PR's GitHub events: on a CI failure or review comment Claude pushes a clear fix, asks the user when a comment is ambiguous or architectural, and replies on GitHub under the user's account labelled as Claude Code. GitHub sends no event when the base branch moves, so auto-fix cannot react to new merge conflicts.

## Detailed notes

### Terminal → cloud
- `claude --cloud "Fix the authentication bug in src/auth/login.ts"` creates a new cloud session for the current repo; the cloud VM clones the GitHub remote at the current branch, not the local checkout. One repo at a time. `--remote` is a deprecated alias.
- With `-p` and a session ID or claude.ai/code URL, `--cloud` instead queues a message into an existing cloud session (follow-ups from the CLI).
- From the Desktop app's Code tab, "Continue in cloud" sends a local session to the cloud. From the CLI you "can't push an existing terminal session to the cloud".
- Cloud sessions persist with the laptop closed and can be monitored from the mobile app.

### Cloud → terminal (teleport)
- `claude --teleport` (picker) or `claude --teleport <session-id>`; `/teleport` or `/tp` inside a session; `t` from `/tasks`; inside the cloud session, `/teleport` prints the exact command.
- Requirements: clean git state (commit or stash), run from a checkout of the same repository (not a fork), the session's branch pushed to the remote, same claude.ai account; teleport requires claude.ai subscription authentication. Fetches never prompt (password/passphrase prompts make the fetch fail).
- The terminal gets its **own copy**: new work there stays local and does not appear in the cloud session; to keep steering from the phone, start `/remote-control` locally.
- `--remote-control` is distinct from `--cloud`: it lets you monitor and steer a local CLI session from claude.ai or the Claude app.

### Auto-fix pull requests
- Needs the Claude GitHub App. Turn on from the PR's menu in a cloud session, `/autofix-pr` from the terminal on the PR's branch (spawns a cloud session), the mobile app, or by pasting a PR URL.
- Behaviour per event: clear fix → change, push, explain in the session; ambiguous or architecturally significant → ask the user first; duplicate/no-action → note and move on.
- Replies on review threads are posted with the user's GitHub account and labelled as Claude Code. Warning: this can trigger comment-driven automation (Atlantis, Terraform Cloud, `issue_comment` Actions); consider disabling auto-fix where a PR comment can deploy infrastructure.
- No webhook when the base branch advances → no automatic conflict handling; ask Claude to rebase.
- Unavailable where PR Steward works on the repo's PRs.

### Limitations
- Cloud sessions share rate limits with all other Claude usage on the account (parallel tasks consume proportionally more). Pulling a session locally requires the same account. Repo cloning in Anthropic-hosted environments and PR creation require GitHub (GHES supported on Team/Enterprise; other hosts via self-hosted environments).

## Key quotes
1. "From the CLI, session handoff is one-way: you can pull cloud sessions into your terminal with `--teleport`, but you can't push an existing terminal session to the cloud." (Move tasks between terminal and cloud)
2. "The terminal gets its own copy of the session: new work there stays local and doesn't appear in the cloud session" (Continue a cloud session in your terminal)
3. "GitHub does not emit a webhook when the base branch advances and creates a merge conflict, so auto-fix can't react to conflicts on its own." (Auto-fix)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "Claude Code features (... remote/web sessions)" | `--cloud`, `--teleport`, Continue in cloud, Remote Control and auto-fix documented | ✅ confirmed |
| F-003: the factory should fix its own CI failures and review comments before a person sees them [S-076] | Auto-fix does this per PR but asks the user for ambiguous comments and cannot see base-branch conflicts | ✅ confirmed with a gap (conflicts need polling, cf. S-582's 30 s poll) |

## Relevance to our framework
- **(a) Pattern:** *handoff via git*: the branch is the unit that moves between attended and unattended; the conversation follows but is copied, not shared. Plus *PR babysitting by event subscription* with "fix if clear, ask if ambiguous".
- **(b) Lightest adoption:** make the work item's branch the handoff unit in the factory too: a factory run (unattended) and `factory start` (attended) operate on the same item branch, so "take over" = `factory start <item>` on the pushed branch, and "hand back" = push and `factory request`-style resume. No conversation transfer needed; the brief and run log carry context (runtime invariant: resume from branch, brief and run log alone).
- **(c) Values:** fits *the client owns it* (state is in git, not in the vendor session) and *protect human attention* (ask only when ambiguous). Auto-fix posting as the user's identity strains *autonomy inside bounds* and accountability; the factory should post as its own app identity and never under a person's account.
