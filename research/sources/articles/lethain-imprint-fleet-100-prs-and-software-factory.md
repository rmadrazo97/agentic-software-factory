# Shipping 100+ PRs to production in a week (+ "Trying the Software Factory pattern.")

> **Source record**
> - **ID:** S-076
> - **Author / org:** Will Larson (CTO, Imprint), blog *Irrational Exuberance* (lethain.com)
> - **Type:** article (two related first-hand blog posts)
> - **Date:** 2026-11-22 ("Shipping 100+ PRs…"); 2026-09-20 ("Trying the Software Factory pattern.")
> - **URL:** https://lethain.com/passing-100-prs-in-a-week/ and https://lethain.com/software-factory-experiment/ (HN discussion of the second post: https://news.ycombinator.com/item?id=49777913, 46 comments)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both posts in full; HN thread read via the Algolia API. Linked earlier posts on verification and the Explorer pattern were not opened; the small-change post is its own record, S-077)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
A CTO's first-hand log of how a six-year-old fintech (Imprint) moved from 5–10 to 80–100+ merged PRs per week per engineer-operator, told as a sequence of **moving bottlenecks**: CI/CD and feature flags → stale knowledge base → no common task system (Jira → Linear company-wide) → laptop-bound agents (built a cloud harness, "fleet") → human-gated configuration (internal MCP with propose/approve) → slow PR approvals → unverifiable PRs → running out of easy work → **orchestration overhead**, solved by a once- or twice-daily `/my-open-work` triage skill. The September post describes the "software factory" loop (`/linear-project-loop`) that audits a project's goals and metrics, files and works issues, and can run in a lower-frequency post-release mode. It is one of the most concrete public accounts of how a human operator plugs into an always-on cloud harness: event-driven agents, a daily human triage pass, human approval for sensitive changes, and loops that generate their own work.

## Detailed notes

**"Shipping 100+ PRs to production in a week" (Nov 2026)**
- Result: 115 merged PRs in the calendar week of 9 Nov; best seven-day window 170 (17 nuanced/UX PRs from a laptop harness, 153 from the cloud harness **fleet**; ~150 production PRs continuously deployed but not necessarily released, ~20 skills/internal tools).
- Context: fintech with reliability, security and revenue stakes; not AI-native, so practices were retrofitted.
- Mental model: the same development loop as always, optimised one bottleneck at a time (5–10 → 20 → 40 → 80–100 PRs/week).
- Sequence of bottlenecks and fixes:
  1. **Deployment and release** (Dec '25/Jan '26): modern CI/CD and feature flags first; otherwise nothing later matters.
  2. **Context poison** (Feb): RFCs/PRDs surfaced to agents were often wrong. Moved context into repos (e.g. Terraform), cleaned Notion, removed inaccurate documents; a manager added loops that update stale docs from code changes.
  3. **Structured issues** (Jun): whole company moved from Jira to Linear for one place where issues can be added from UI, Slack and agents.
  4. **Orchestrated agents** (Jul–Oct): even with many local agents, people had more tasks than they could track, and more "grooming" work than expected (new **merge conflicts**, responding to PR comments, CI failures). Built **fleet** so work runs in the cloud with the laptop closed, **triggered by events** rather than dozens of laptop loops. Adoption needed it to beat the local experience: unlimited concurrency, laptop independence, MCPs/tools by default (important for non-engineers), reacting to events instead of polling (new comments, build failures).
  5. **Internal MCP** (Sep): agents can read all configuration values and **propose** updates; drafts get automated safety review, but **approval stays with task-specific human roles in the UI**. Also exposed via Slack agents, removing access gates for diagnosis.
  6. **Slow PR approvals** (Oct): adopted the small-change fast path (S-077) and allowed some fleet-made changes to be approved by **a single person**; about half of changes now use one of these. Larson calls "approval is the bottleneck" a misread: the real problem was PR quality.
  7. **Verification** (Oct): agents' PRs were hard to approve because verification was missing or ambiguous; adopted parts of poteto's pstack (including formal verification). He now mostly reviews **verification files** and decides from them whether to read the PR in detail.
  8. **Running out of easy work** (Oct–Nov): created work sources: loops that maintain verifications, review recent launches, check new errors, prune stabilised feature flags; the software-factory pattern ("like having a mid-level engineer proactively thinking about a problem", though setting it up and **triaging its suggestions** needs focused human attention); event sources (static-analysis findings, new errors in logs, customer-support concerns, and a **"distress tool"** every harness can use to flag problems for triage).
  9. **Orchestration via `/my-open-work`** (Nov): with so many concurrent tasks, orchestration itself became the burden. A skill run **once or twice a day** pushes the cloud harness to recover from failures, schedules new issues onto it, walks him through **open questions needing human input**, and identifies changes needing **his personal review**. He expects it to become an automatic **every-morning** process for everyone.
  10. **Hard work** (now): the bottleneck is deep product/partner/fintech thinking; experimenting with an "Explorer pattern".
- Current top bottlenecks: accelerate hard work; increase verification coverage (e.g. a reusable feature-flag simulation tool instead of one-off shims); orchestration without human involvement (automate `/my-open-work` each morning).
- Skeptical of "CI/CD is dead / code review is dead" memes for software with correctness, security, compliance and partner-integration demands. Merged PRs/week "asks questions" rather than answering them; his PRs are simpler than senior engineers'.

**"Trying the Software Factory pattern." (Sep 2026)**
- 2026 adoption timeline at Imprint: Jan everyone on Claude Code daily; Mar everyone else (non-engineers) on Claude Code or Cowork; Apr ~10 local workspaces each with a checkout of every repo, for cross-repo PRs; Jun Jira → Linear; Jul orchestrated harness "Agent Fleet", similar to Stripe's Minions.
- Factory = loop on a broad goal and let the harness drive progress. Skill `/linear-project-loop`: (1) audit the project's goal definition: an RFC in Notion (goals, measures, approach) and a Datadog dashboard or Snowflake queries; if missing, iterate with the human to create them; (2) review metrics and issues; add new issues; update moved ones; (3) work non-blocked tasks: write/update PRs, **ping for review, ask clarifying questions**; (4) take the next task if the project description is fresh, otherwise restart at step 1.
- Runs locally for now; planned to move onto the orchestrated harness used for one-off tasks.
- It mirrors how he works and exposed where he was "hoarding" project state in his head. A less frequent **post-release mode** would catch adoption spikes or rising error rates (example: passkeys launch).
- Dependencies compound: Datadog MCP + Snowflake for goal tracking, Linear as single source of company work state, a harness independent of the laptop.

**HN discussion (49777913), main viewpoints**
- Skeptics: "pattern" is just an operational loop / management process; asks for evidence of shippable, maintainable, economically viable output and market-share gains; token costs.
- Practitioners: UI and mobile acceptance testing still need humans; humans as "project garbage collector" while agents run; one commenter's manager session reads/writes issues and dispatches them to workers, routing similar work to the same sandbox **to minimise merge conflicts**; worry that non-engineers (PMs, sales) produce bloated AI-generated skills.
- Critique that the human deciding everything up front turns development into waterfall, versus continuous human+LLM steering.

## Key quotes
1. "there were more grooming tasks than expected, for things like dealing with new merge conflicts, responding to comments on pull requests, and dealing with CI/CD failures." (100+ PRs, orchestrated agents)
2. "Now an agent can pull down all values, and can propose updates, but every update remains reviewed and approved by a human with full context." (100+ PRs, internal MCP)
3. "the bottleneck wasn't pull request approval, but instead generating approvable pull requests." (100+ PRs, verification)
4. "I imagine in a month or two this will be an automated process that happens for all of us every morning" (100+ PRs, on `/my-open-work`)
5. "forcing me to recognize the places where I was accidentally hoarding parts of the state for myself" (Software Factory pattern)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11 "Protect human attention": bounded digests | A daily `/my-open-work` triage (open questions, needed reviews, failed runs) became the key unlock; planned to become an automatic morning digest | ✅ confirmed (and gives a concrete shape) |
| F-001 principle 9 "Evidence over assertion" | Reviewer reads verification files first and decides from them whether to read the PR | ✅ confirmed |
| F-001 principle 1 "Governed, not dark" | Human approval kept for config changes and sensitive PRs; single-approver allowed for some harness changes; skeptical of "code review is dead" | ✅ confirmed |
| Otherwise | Bottleneck sequence, event-triggered cloud harness, work-generating loops | New topic (Q9) |

## Relevance to our framework
- **All three ways of working meet here.** Autonomous dev (fleet, factory loop on Linear projects), AMS (loops for new errors, stale flags, launch reviews, static-analysis findings, a harness "distress tool"), and human hours (laptop harness for nuanced UX work; non-engineers on Claude Code/Cowork; humans approve config changes).
- Patterns to adopt: **one tracker as the single source of state** for humans and agents; **event-triggered cloud harness** (not polling, not laptops) that also handles grooming (merge conflicts, review comments, CI failures); **daily human triage digest** (`/my-open-work`) listing failed runs to recover, new work to schedule, questions needing a human, and PRs needing that person's review; **propose/approve split** for agents touching config; **verification files as the review entry point**; **work-generating loops** whose suggestions a human triages.
- Warns that once agents are fast, the bottleneck moves to orchestration and to hard, judgment-heavy work: the factory must budget human attention for those.
