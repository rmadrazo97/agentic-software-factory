# Headless Coding Agents: Practical Examples of Background Jobs That Work While You Sleep

> **Source record**
> - **ID:** S-083
> - **Author / org:** Ben Potter (Product Manager, Coder)
> - **Type:** article (vendor blog post describing the company's own internal workflows)
> - **Date:** 2026-10-27
> - **URL:** https://coder.com/blog/headless-coding-agents-practical-examples-of-background-jobs-that-work-while-you (read via the site's `.md` version of the same URL)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (text; embedded screenshots and the linked workflow/skill files in coder/coder and coder/registry were not opened)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Coder describes four headless background jobs it runs on its own repositories, triggered by GitHub events, labels, slash commands or a weekly schedule rather than by a person prompting: a docs check on every PR, weekly module scorecards, a first-pass issue triage, and a multi-round "panel of agents" code review. The post's value for Q9 is its precise contrast between synchronous agent use (the human is trigger, reviewer and identity) and background jobs (event trigger, bot identity, instructions in the repo, an artefact left behind, nobody watching), and its rules for fitting background work into human workflows: post where people already look, one sticky comment instead of many, silence only when the agent actually looked, wait for human approval before triage turns into code, and "keep a person in front of the merge". It is a vendor post, but the examples are linked to public PRs.

## Detailed notes

**Synchronous vs headless**
- Running Claude Code yourself: you are the trigger, the reviewer and the identity; every commit is yours. Most Coder staff still work this way day to day.
- A background job: starts on an event (PR opened, issue labelled, Monday morning); runs as a bot account; instructions live in the repo (skill or rubric); leaves an artefact (PR comment, Discussion, draft PR); nobody is watching (often runs at night), so it must clean up and report failure.

**Example 1: doc-check on every PR**
- GitHub Action on PR opened/pushed/ready-for-review; starts an agent chat that follows a repo skill: read the diff, search docs, comment only if something is missing or wrong.
- Real case: flagged that a CLI change (new confirmation prompt) would break scripted nightly updates; its suggested location for the note was wrong; the author pushed a fix and explained in the PR description; the re-run read both, agreed and **updated the same comment**.
- Lessons: skip PRs that only touch tests, lockfiles or CSS (a label forces a run); keep the prompt short and rules in the skill; one sticky comment, quiet when fine; one workspace per PR, stopped after each review and deleted on merge (idle "zombie" workspaces overloaded the host); if the agent couldn't reach its workspace it must say it couldn't review.

**Example 2: module scorecards (weekly)**
- A plain-English rubric (SCORECARD.md); a weekly workflow scores every module and keeps one Discussion per module plus a pinned index; PRs get a scorecard check; maintainers can run `/scorecard` on fork PRs. Not a gate but a **backlog anyone can pick up**; Coder's own Claude Code module scored 65/100. Uses a single model call per module, not a full agent workspace.

**Example 3: first-pass issue triage**
- Starts only when a person adds the `chat-triage` label; agent reads the issue, finds a root cause, writes a plan and **waits for approval before writing code** ("a head start, not a jump-scare PR").

**Example 4: panel-of-agents code review**
- Author comments `/coder-agents-review`; one chat per PR reused across rounds; spawns specialist reviewers in parallel (security, concurrency, database, test coverage, product), cross-checks agreements and contradictions, posts one GitHub review with P0–P4 inline comments. Small/docs-only PRs get a lighter review.
- Rounds: reads author replies and the new diff, checks off fixes, raises only new issues; findings keep stable IDs. One PR went through seven rounds in about two hours before panel approval. Authors can delegate the back-and-forth to their own agent; **a person still merges**.

**Course scenario (product pitch)**
- Backlog worked two ways: ask an agent in chat, or assign the issue to an agent bot and let a workflow pick it up; both return **draft PRs under your name**, with branch protection as the checkpoint.

**Lessons**
- Start with chores; write the standard down in the repo; post where people already look; keep a person in front of the merge; advice first, gates later (the scorecard is trusted because it blocks nothing).
- Future: scheduled Slack reports, recurring dashboards; "a handful of quiet jobs" rather than one developer babysitting one session.

## Key quotes
1. "When you run Claude Code yourself, you are the trigger, the reviewer, and the identity." (Synchronous agents vs. headless background jobs)
2. "Silence can't mean 'fine' if the agent never looked." (Example 1)
3. "The person who labeled the issue gets a head start, not a jump-scare PR." (Example 3)
4. "Keep a person in front of the merge. Background jobs comment, score, and plan. People still approve." (Looking forward)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 3: model review advisory, never a hard merge gate | Agent jobs comment, score and plan; scorecards deliberately non-blocking; humans merge | ✅ confirmed |
| F-001 principle 11: bounded digests, an "All clear" exit | One sticky comment, silent when fine, explicit "couldn't review" on failure | ✅ confirmed |
| Otherwise | Event/label/slash-command triggers for background jobs alongside human sessions | New topic (Q9) |

## Relevance to our framework
- **AMS and autonomous dev:** a catalogue of low-risk always-on jobs (docs drift, standards scoring, triage-to-plan, multi-round review) and their failure modes (zombie workspaces, silent failures).
- **Human hours:** gives explicit **plug-in points** for humans: labels and slash commands to summon background work, approval before code, draft PRs under the requesting human's name, sticky comments in the PR, and a human at the merge.
- Adoptable patterns: the five-property definition of a background job (event, bot identity, repo-held instructions, artefact, unattended cleanup); "advice first, gates later" for introducing new factory checks; stable finding IDs across review rounds.
- Caveat: vendor content promoting Coder's products; no quantitative results.
