# Google Jules: Suggested Tasks (proactive scanning) and Scheduled Tasks (+ "New updates make Jules a proactive AI partner" and "Continuous AI Overview")

> **Source record**
> - **ID:** S-283
> - **Author / org:** Google Labs (Jules docs); blog post by AK Kulkarni (Product Management, Google Labs)
> - **Type:** platform/repository (official product documentation) + article
> - **Date:** docs unknown (living docs); blog post 2025-12-10
> - **URL:** https://jules.google/docs/suggested-tasks/ (+ https://jules.google/docs/scheduled-tasks/, https://jules.google/docs/guides/continuous-ai-overview, https://blog.google/technology/developers/jules-proactive-updates/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all four pages; the guide page has no visible author or date)
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Jules is Google's asynchronous coding agent. Its "Continuous AI" launch added two ways for the agent to start work nobody asked for. **Suggested Tasks** scans a repository and surfaces proposed tasks as cards with context, a rationale and a confidence score; a human must click Start before anything runs, and dismissals are used as feedback. The scope is deliberately narrow (resolvable `#TODO` comments) and opt-in per repository, with a cap of five repositories at launch. **Scheduled Tasks** run a fixed prompt daily, weekly or monthly; Google's Stitch team ran a "pod" of role-specific scheduled agents (performance, security, accessibility, test coverage) and says this made Jules one of the largest contributors to the Stitch repository. It is a small but clear example of "the agent proposes, the human starts".

## Detailed notes

**Suggested Tasks (docs, experimental)**
- Jules scans the codebase for improvements and proposes implementation plans as Suggested Tasks. Current scope: `#TODO` comments that describe resolvable tasks; more types promised.
- Opt-in: enable "Proactivity" per repository; scanning starts immediately and suggestions appear after a few minutes if something resolvable is found. Scans then repeat periodically (no frequency given).
- Limit: up to five repositories at launch (blog: "higher limits soon").
- Review: a suggestion card in the dashboard; click it to see context and rationale; click **Start** to run it. Periodic email when new tasks are found.
- **Dismissal as feedback:** a dismissed suggestion is used to learn preferences and improve future suggestions.
- Guide page adds: each suggestion includes a rationale and a **confidence score** for making the change independently; several tasks can be started in parallel. Tip: if nothing is suggested, ask Jules to write inline TODOs, which it will then surface (the agent can seed its own future work through committed TODOs).
- Availability at launch: Google AI Pro and Ultra subscribers.

**Scheduled Tasks (docs)**
- Any task can be made recurring (Daily, Weekly; guide also says monthly) from the task input; the Scheduled tab shows last and next run; tasks can be deleted but not edited (delete and recreate).
- Recommended for "maintenance jobs that require consistency but minimal human oversight". Three templates from the Stitch team: a performance agent ("one optimization at a time"), a design/UX agent (small touches of delight and accessibility), a security agent.
- Guide example: a scheduled nightly NPM release; when it broke, Jules found and published a fix under the nightly tag.

**Render integration (blog and guide)**
- When a Jules PR's preview deployment fails on Render, the failure is reported back to Jules automatically, which analyses the logs, writes a fix and pushes a commit or opens a PR "for your review".

**Blog framing**
- Every codebase collects small tasks, drift and maintenance work; Google is "betting on proactive agents" that surface meaningful tasks and prepare fixes nobody asked for, while prompting remains how the human steers.
- Stitch case: daily Jules agents with roles (performance tuning, security patching, accessibility, test coverage) did background work so the human team could focus on complex features (no numbers given beyond "one of the largest contributors").

## Key quotes
1. "You remain in control of your backlog." (Suggested Tasks docs, Feedback and Dismissal)
2. "Scheduled tasks are best used for maintenance jobs that require consistency but minimal human oversight." (Scheduled Tasks docs, Common Use Cases)
3. "Prompting remains how you steer. Proactivity is how Jules becomes a partner that thinks ahead." (Blog)
4. "giving you a confidence score on making that change independently" (Continuous AI Overview, Suggested Tasks)
5. "This background work has made Jules one of the largest contributors to the Stitch repository" (Blog)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-013 (Cognition): agents surface daily improvement ideas for humans to pick | Jules surfaces suggested tasks with rationale and confidence; a human starts or dismisses each | ✅ consistent (a second vendor with the same pattern) |
| F-003 lane A: autonomous development started by schedules | Scheduled Tasks are exactly schedule-started agent runs, with role-specific "pods" | ✅ confirmed |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** start observers on a **narrow, verifiable category** (Jules: explicit TODOs) before widening. Each suggestion carries context, a rationale and a confidence score.
- **(b) Dedupe and noise control:** opt-in per repository, a small repository cap, periodic (not continuous) scans and email digests rather than per-item pings. Dismissals feed back into what is suggested. Watch out for agents seeding their own future work (the "write TODOs, then they get surfaced" tip): agent-written TODOs should not count as human intent.
- **(c) Prioritisation and budgets:** caps on scope (repositories) and cadence (scheduled runs) are the budget; confidence score can order the suggestion list.
- **(d) Human triage and approval:** a suggestion does nothing until a person clicks Start, which is the simplest form of "observer proposes, human admits". Dismiss is one click and is recorded.
- **(e) Routing into lanes and tiers:** suggested tasks → human-admitted lane A items; scheduled role agents (performance, security, accessibility, tests) → lane A/B producers whose PRs go through the normal tiers. Deployment-failure feedback (Render) belongs to the same work item and lane as the PR that caused it, not a new item.
