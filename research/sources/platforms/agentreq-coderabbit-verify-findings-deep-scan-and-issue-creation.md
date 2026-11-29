# CodeRabbit: turning agent findings into tickets (Verify bugs and blockers, Deep Scan runtime verification, issue creation from chat, Issue Enrichment duplicate detection, ticket-triage automations and spend limits)

> **Source record**
> - **ID:** S-284
> - **Author / org:** CodeRabbit (docs.coderabbit.ai)
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs, retrieved 2026-11-29)
> - **URL:** https://docs.coderabbit.ai/verify/results (+ https://docs.coderabbit.ai/security/runtime-verification, https://docs.coderabbit.ai/issues/creation, https://docs.coderabbit.ai/issues/enrichment, https://docs.coderabbit.ai/automations/guides/triage-engineering-tickets, https://docs.coderabbit.ai/automations/manage; read as `.md` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for Verify results, runtime verification, issue creation and the ticket-triage guide; Issue Enrichment read for its feature list; automations/manage read for the spend-limit section only
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
CodeRabbit shows several distinct routes by which agent findings become tracked work, each with its own gate. (1) **Issue creation from chat:** a person mentions `@coderabbitai` in a review thread and asks for an issue; the agent writes it with code context and discussion history into GitHub, GitLab, Jira or Linear. (2) **Verify** (open beta), which tests user journeys in a browser, tracks bugs and blockers per repository with screenshots and session recordings, links repeat sightings of the same bug, closes a finding when a later run verifies the fix, and can **auto-create tickets from scheduled runs for new findings only**, choosing "bugs only" or "bugs and blockers". (3) **Deep Scan runtime verification:** for new or reopened Critical/High security findings it writes a reproduction guide and can run it in an isolated test environment, returning Reproduced, Could not reproduce or Inconclusive with evidence. (4) **Issue Enrichment** comments possible duplicates and related issues on every new GitHub issue. Spend is capped by an org-wide monthly cap plus per-channel automation limits.

## Detailed notes

**Issue creation from review conversations**
- Triggered by a person: mention `@coderabbitai` in a PR review or comment thread and ask for an issue; for Jira, a new issue or a sub-task of an existing one. GitHub/GitLab need no setup; Jira and Linear need a connection.
- The created issue includes code context and discussion history. Best-practice cards: say which tracker, name an assignee, state priority or sprint in the request.
- `chat.integrations.jira.issue_template` (up to 3,000 characters of headings) shapes the description; the docs warn that instructions about project, type, labels, assignee or custom fields in this template are not a reliable control channel.

**Verify: bugs and blockers with evidence**
- Each run and scenario gets one outcome: Bugs (product defect supported by test evidence), Blocked (execution/infrastructure error), Blockers (missing prerequisites such as credentials or test data), Failed, Passed, Inconclusive, Skipped, Superseded, Generated-not-run. Precedence: Bugs > Blocked > Blockers > test verdict. "Passed" does not imply full coverage; "Skipped" is not a pass.
- Evidence: screenshots, session recordings (shortened and full, with markers where assertions and bugs occurred), text logs, and for PR runs the API requests and responses. Secrets are redacted in text (not in screenshots or video).
- PR-run findings stay on the PR; they don't block merging, can't be dismissed, and have no "create ticket" action (copy as Markdown instead). If a scenario expects behaviour that the PR changes on purpose, edit or delete the scenario.
- Journey-run findings are tracked per repository on Bugs and Blockers pages (filters: branch, environment, status). A bug shows description, actual vs expected behaviour, reproduction steps and evidence; a blocker shows impact, blocked tasks and a suggested remediation.
- **Dedupe and lifecycle:** a bug is linked to the same bug found in earlier runs ("occurrence history"); a finding closes when a later run of the same journey on the same branch and environment verifies the fix, and reopens if it reproduces.
- **Tickets:** set repository defaults once (tracker, team/project, default status, optional assignee, priority, labels), then "Create ticket" on a finding. Schedules can **auto-create issues** for **new findings only**, as "Bugs only" or "Bugs & blockers". When a scheduled retest closes a finding, the linked Jira/Linear issue moves to Done automatically.
- "Fix with Coding Agent" prefills a task with the finding and a link back, but **nothing runs until a person starts it**; the first agent turn on a Verify fix task is free.

**Deep Scan runtime verification (security findings)**
- After a Deep Scan, CodeRabbit looks only at findings that are **new or reopened**; unchanged carried-over findings get no new guides or runs.
- Default: reproduction guides for Critical and High findings; verification runs per repository setting (Off / Critical / Critical+High / Medium+ / All). Verification level cannot be broader than the guide level. Warning: an unconfigured scan dialog preselects Critical verification, which is billed.
- Guide generation first rechecks the current source; if the finding is gone, it says so and stops.
- Runs execute in an isolated, prepared test environment (never deployed services), stop after 90 minutes, and keep text evidence, limitations and counter-evidence. Results: Reproduced (can reopen a fixed finding), Could not reproduce (does not mark it fixed; a source recheck decides), Inconclusive (no state change). "Application ready" and "Target exercised" flags show whether the test actually reached the code path.
- Viewing needs Security read; generating and running need Security write; runs need a paid agent add-on.

**Issue Enrichment and ticket triage**
- Issue Enrichment (GitHub, open beta, on by default): on each new or edited issue, a comment with possible duplicates, similar issues, related PRs, suggested assignees and labels.
- Triage automations investigate each new Linear/Jira/GitHub issue against the code and post a problem summary, likely cause and suggested fix (with implementation steps and tests) as a comment or in Slack/Discord; a Slack variant suggests owner, priority and effort. None of these templates change issue fields or open a PR. "Implement PRs for labeled tickets" opens a PR only when a person applies a chosen label or status.

**Spend limits (automations)**
- Monthly Agent spend cap for the org; per-Slack-channel "Automation limit" (separate from the limit for runs people start; zero blocks new paid runs); per-scope automation spend limit (e.g. Discord). Busy channels with message triggers should get their own limit. Automations can be paused, and are archived automatically when their destination disappears.

## Key quotes
1. "Only new findings create issues." (Verify results, Automatic tickets from schedules)
2. "Findings carried over unchanged from earlier scans don't get new guides or runs." (Runtime verification, What happens after a Deep Scan)
3. "A setup failure or an untested path is not evidence that a vulnerability is absent." (Runtime verification, Interpret runtime results)
4. "Review the task and start it yourself; nothing runs until you do." (Verify results, Copy a finding or fix it with Coding Agent)
5. "Channel message triggers on busy channels can start many runs, so give those channels their own limit." (Manage automations, Spend limits)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-130: CodeRabbit Triage ranks PRs by value and nominates close candidates, never for security or high-risk work | Not covered by these pages; these cover the earlier step, how findings become tickets | — complementary |
| F-007 (self-built QA gates): evidence over claims | Verify outcomes require test evidence for "Bugs"; runtime verification separates "could not reproduce" from "fixed" and checks that the target path was exercised | ✅ consistent |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** a raised bug needs actual vs expected behaviour, reproduction steps and evidence (recording, screenshots, logs, API traces). Separate **bugs** (product defects) from **blockers** (the agent could not test: missing credentials or data) and from **inconclusive**; only bugs are raised by default. For security, raise only after a reproduction attempt, and record whether the target path was exercised.
- **(b) Dedupe and noise control:** raise only **new or reopened** findings; link repeat sightings to one item (occurrence history); recheck the current source before acting; run duplicate detection on every new item (human- or agent-raised).
- **(c) Prioritisation and budgets:** severity thresholds decide which findings get expensive verification; org monthly cap plus per-source limits (a noisy channel gets its own limit).
- **(d) Human triage and approval:** ticket creation from review is human-initiated; fix tasks are prefilled but started by a person; triage automations comment and suggest owner, priority and effort but never change fields; PRs are opened only when a human applies a label. Repository-level ticket defaults (team, status, labels) are set once by a human.
- **(e) Routing into lanes and tiers:** close the loop automatically: when a later verification run confirms the fix, the linked item moves to Done, and if it recurs it reopens. In our factory, an observer item should carry its verifying check so lane B can close it without a person, while admission into a lane stays a human (or label-rule) decision.
