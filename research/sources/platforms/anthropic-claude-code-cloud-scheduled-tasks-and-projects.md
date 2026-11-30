# Claude Code in the cloud: scheduled tasks (formerly routines), Projects, session handoff (teleport), session sharing and PR auto-fix

> **Source record**
> - **ID:** S-088
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** unknown (living docs; current as retrieved). Scheduled tasks are a research preview; Projects are a public beta on Pro/Max/Ultra only
> - **URL:** https://code.claude.com/docs/en/routines ; https://code.claude.com/docs/en/claude-projects ; https://code.claude.com/docs/en/claude-code-on-the-web ; https://code.claude.com/docs/en/share-sessions (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the four pages were downloaded in full; read closely were the scheduled-tasks overview, use cases, run management, permissions-during-a-run sections; Projects intro, Overview pane, tuning, approvals and limitations; cloud page sections on moving sessions between terminal and cloud and on auto-fix; the sharing page up to troubleshooting. Not read in detail: API/GitHub trigger reference, environment/network sections, Projects setup and memory sections.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted documentation)

## Summary
These pages describe how one vendor's product combines **unattended runs** and **interactive human sessions** on the same substrate. A cloud **scheduled task** is a saved prompt + repos + connectors, started by a schedule, an API call (e.g. from monitoring or a deploy pipeline) or a GitHub event; every run becomes an ordinary session a human can open, review, continue, or unblock. **Projects** turn one ongoing conversation into a coordinator that spawns parallel "threads" and shows an Overview grouped by what needs the human (Ready for review, Waiting on you, Working, Landing...). Sessions move between surfaces (cloud to terminal with `--teleport`, desktop to cloud), can be shared read-only with teammates, and can **auto-fix** their PRs by reacting to CI failures and review comments. Autonomy is set by permission mode: cloud runs start in **auto mode** (a classifier approves or blocks actions) and stop to wait for a human on ask-rules or repeated blocks.

## Detailed notes

### Scheduled tasks (formerly routines)
- Definition: saved Claude Code configuration (prompt, one or more repos, connectors) run on Anthropic cloud or an org's self-hosted environment, so it works with the laptop closed.
- Triggers, combinable on one task: **schedule** (hourly/nightly/weekly or one-off), **API** (HTTP POST with bearer token; body passed as text), **GitHub** events (e.g. PR opened, release; PR filters).
- Example uses (from the docs): nightly backlog grooming with labels/owners and a Slack summary; **alert triage** where monitoring calls the API and the run opens a draft fix PR so "on-call reviews the PR instead of starting from a blank terminal"; bespoke code review on PR open; deploy verification posting go/no-go; weekly docs-drift PRs; porting merged SDK changes to a sibling SDK.
- Runs are full sessions: open one to see what Claude did, review changes, create a PR, or **continue the conversation**. History marks Succeeded/Failed/Cancelled, which describes how the session ended, not whether the work was done ("open the run and read its transcript").
- Controls: Run now, pause/resume, edit, delete; `/schedule list|update|run` from the CLI, including asking why a run did nothing.
- Branch safety: work is pushed to `claude/`-prefixed branches unless the prompt says otherwise; push limits are enforced with GitHub branch protection/rulesets on the connected identity. If GitHub access lapses, runs are skipped for up to 72 hours, then the task turns off.
- Org governance: Owners can turn scheduled tasks off for everyone; Enterprise custom roles gate the permission.
- **Permissions during a run:** new cloud runs start in auto mode (classifier allows/blocks); a run stops and waits for a person on actions matching an ask rule or after repeated blocks, and the human answers by opening the run. Publishing artifacts unattended is allowed only under narrow conditions; API- or GitHub-triggered runs always ask first.

### Projects (public beta)
- One ongoing conversation; Claude starts a **thread** (usually a cloud session, optionally on the user's computer via Remote Control) per task, or routes follow-ups to an existing thread in that area. Project instructions and memory reach every new thread.
- **Overview pane** groups threads by state: Ready for review (PR open), **Waiting on you** (needs reply/approval, or failed), Working, Landing (approved/queued to merge), Idle, Resolved (auto-resolved after a week idle). Desktop notifications when a thread errors or needs input.
- The human can open any thread to steer it directly, answer its permission prompt, or stop it. Approvals live inside the thread; telling the coordinator "go ahead" does not reach it.
- Tuning is conversational and saved to project memory as instructions, not enforced settings: "propose threads and wait for my go-ahead", "run at most two threads at a time", "don't open a pull request until I've seen the plan". A project can also set up its own scheduled tasks.
- Limits: a project belongs to one user and cannot be shared; no org-level controls in beta; cloud sandboxes pause between turns and may restart from a fresh clone (commit work in progress).

### Moving and sharing sessions
- `--cloud` starts a cloud session from the terminal; `--teleport` (or `/teleport`, `/tasks` then `t`) pulls a cloud session into the local terminal, which gets **its own copy** (local work does not flow back). Desktop can "Continue in cloud". From the CLI handoff is one-way (cloud to terminal).
- Sharing: a cloud or Remote Control session can be shared by link (Team visibility on Team/Enterprise, Public on individual plans). Recipients see the full transcript including tool calls, file contents, command output and any credentials that appeared, so the docs ask you to check before sharing. Views do not update live; recipients of cloud sessions need repo access.

### Auto-fix pull requests
- Claude subscribes to a PR's GitHub activity. On CI failure or review comment: clear fixes are pushed with an explanation; **ambiguous or architecturally significant requests are escalated to the human**; duplicates are noted and skipped. Replies to review threads post under the user's GitHub account but are labeled as from Claude Code. Warning: comment-triggered automation (e.g. Atlantis) can be set off by these replies. Merge conflicts are not detected automatically.

## Key quotes
1. "On-call reviews the PR instead of starting from a blank terminal." (scheduled tasks, Example use cases)
2. "These outcomes say how the session ended, not whether Claude completed the work your prompt describes" (scheduled tasks, View and interact with runs)
3. "Walk away and come back to finished work" (Projects, intro)
4. "They're instructions Claude keeps to, not enforced settings, so a thread limit you give this way isn't a hard cap." (Projects, Tune how Claude runs a project)
5. "if a reviewer's comment could be interpreted multiple ways or involves something architecturally significant, Claude asks you before acting" (cloud docs, Auto-fix)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | Combining scheduled/event-triggered runs with interactive sessions is a new topic for our docs | New topic |

## Relevance to our framework
- **Autonomous maintenance (AMS):** the trigger model (schedule + API + repo events on one task) maps directly onto AMS lanes: alert triage from monitoring, nightly backlog grooming, PR review, deploy verification, dependency/docs drift. The pattern "agent prepares a draft PR; on-call reviews" is a concrete AMS escalation shape.
- **Shared visibility:** every autonomous run is a normal, openable, continuable session. Our factory should make autonomous runs first-class sessions a human can join, not opaque job logs, and should distinguish "session ended" from "work done" in status.
- **Human working hours:** the Projects Overview groups (Ready for review / Waiting on you / Working / Landing) are a ready-made **agent inbox** design for humans supervising many parallel threads.
- **Autonomy and approval:** classifier-based auto mode with escalation on ask-rules or repeated blocks; approvals stay attached to the run that needs them. Note the caveat that conversational limits are not hard caps: a factory needs enforced limits (concurrency, branch rules) outside the prompt.
- **Handoff:** teleport (cloud to local copy) and Remote Control show handoff between autonomous and hands-on modes, but one-way and copy-based; merging back relies on git branches, which our factory should treat as the integration point.
