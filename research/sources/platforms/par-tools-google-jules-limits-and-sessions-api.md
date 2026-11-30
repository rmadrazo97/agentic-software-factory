# Google Jules: "Usage limits" (daily and concurrent tasks per plan) and the Jules API v1alpha (sources, sessions, activities, `requirePlanApproval`, `AUTO_CREATE_PR`)

> **Source record**
> - **ID:** S-596
> - **Author / org:** Google (Jules)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30; API labelled `v1alpha`
> - **URL:** https://jules.google/docs/usage-limits/ ; https://developers.google.com/jules/api
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both pages read through a summarising fetcher; numbers below are as returned. The model names in the limits table may lag current model availability.
> - **Cited in:** —
> - **Agenda:** Q34 (complements S-283 on Jules suggested and scheduled tasks)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Jules publishes explicit parallelism caps per plan: **15 tasks per rolling 24 h with 3 concurrent** on the base plan, **100/15** on Pro and **300/60** on Ultra; at the limit the new-task button is disabled while existing tasks remain reviewable. Its API models work as **sources** (a GitHub repo, after installing the Jules GitHub app), **sessions** (one continuous unit of work, like a chat thread, started from a prompt, a source and a `startingBranch`) and **activities** (each step: `planGenerated`, `planApproved`, `progressUpdated`, `sessionCompleted`, plus artifacts `bashOutput`, `changeSet` with a git patch, base commit and suggested message, and `media`). Plans are auto-approved by default; `requirePlanApproval: true` makes a person approve via `:approvePlan`. PRs are off by default; `automationMode: AUTO_CREATE_PR` puts a PR URL in the session outputs. There are no webhooks: clients poll `GetSession`, `ListSessions` or `ListActivities`.

## Detailed notes

### Limits (usage-limits page)
| Plan | Daily tasks (rolling 24 h) | Concurrent tasks |
|---|---|---|
| Jules | 15 | 3 |
| Jules in Pro | 100 | 15 |
| Jules in Ultra | 300 | 60 |
- Paid plans via Google AI plans, individual @gmail.com accounts only (18+); family members have separate limits. At the limit the new-task button is disabled with an explanation; history and reviews are unaffected.

### API (v1alpha)
- Concepts: Source, Session, Activity. Session settings: `githubRepoContext.startingBranch`; `requirePlanApproval` (default false = auto-approve); `automationMode: AUTO_CREATE_PR` (optional; default no PR).
- Code changes arrive as `changeSet` artifacts (git patch + base commit + suggested commit message); with automation on, the PR appears in `outputs`.
- Sending a message returns an empty response; the reply is read by listing activities again. Progress by polling; no push notifications described.
- Alpha: "experimental", specs and keys may change; stable and experimental versions to be maintained together later.

## Key quotes
None recorded verbatim: both pages were read through a summarising fetcher, so only the numbers and field names above are reported.

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Values: "cap every run in turns, budget and time"; queues sized to capacity | Jules caps concurrency (3/15/60) and daily tasks (15/100/300) per person | ✅ consistent (vendor uses per-person WIP caps) |

## Relevance to our framework
- **(a) Pattern:** *published per-person WIP caps* (concurrent and daily) with a disabled "new task" control rather than a silent queue; a *plan-approval gate as an opt-in session flag*; PR creation as an explicit mode; the change delivered as a patch with base commit.
- **(b) Lightest adoption:** state the factory's own caps the same way on every door: concurrent runs per person and per lane, and `maxOpenPRs`, shown to the person before they dispatch. Map `requirePlanApproval` to the factory's existing plan/spec gate for higher tiers; keep it off for low tiers.
- **(c) Values:** fits *autonomy inside bounds* and *protect human attention*. Jules is consumer-account-only for paid plans and polling-only, so it is a reference for caps and API shape, not a runner candidate (*seams, not vendors*).
