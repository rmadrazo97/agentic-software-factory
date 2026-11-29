# Sentry Seer: Autofix automation gates and stopping points, PR iteration, coding-agent handoff, AI-enhanced issue grouping (+ guest post "From 57 bugs to 1, thanks to Seer")

> **Source record**
> - **ID:** S-278
> - **Author / org:** Sentry (docs); guest post by Dan Mindru on the Sentry blog
> - **Type:** platform/repository (official product documentation) + article
> - **Date:** docs unknown (living docs; they announce a billing change for 2026-12-08); blog post 2026-07-23
> - **URL:** https://docs.sentry.io/product/ai-in-sentry/seer/autofix/ (+ https://docs.sentry.io/product/ai-in-sentry/seer/, https://docs.sentry.io/concepts/data-management/event-grouping/, https://docs.sentry.io/pricing/quotas/manage-seer-budget/, read as `.md` sources; https://blog.sentry.io/57-bugs-to-1/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all four docs pages and the blog post)
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Sentry's Seer is an observer agent that raises its own work: it watches incoming production errors, decides which ones are worth a fix, and can carry an issue from root cause to a drafted PR without anyone asking. The interesting part for us is the **admission gate**: automation only fires on issues with at least 10 events, seen in the last 14 days, and with a sufficient ML "fixability" score; and a per-project **stopping point** (after root cause, after plan, or after PR drafted) caps how far automation goes regardless of confidence. Deduplication happens *before* the agent ever looks: events are fingerprinted into issues, and an embedding model merges semantically similar new errors into existing issues. A practitioner guest post reports the effect: PRs arrive every few days, are usually small, and the backlog fell from 57 bugs to 1, with hard bugs still needing a human.

## Detailed notes

**Autofix flow (docs)**
- Four steps: root cause analysis → solution identification → code generation (optionally open a PR, or hand off to a coding agent) → PR iteration. Any step can also be run by hand from the issue page.
- Evidence it uses: issue details (stack traces, event metadata), distributed traces, logs, profiles, linked GitHub/GitLab code (multi-repo), interactive feedback, Sentry docs. The root-cause output shows the sequence of events with links to the exact code lines and telemetry; the guest post shows Session Replay appearing as evidence.
- Seer reads rules files from Cursor, Windsurf, Cline and Claude Code (CLAUDE.md), so analysis and fixes follow the repo's agent conventions.

**When automation runs (the admission gate)**
- Automation is opt-in per project. It triggers only on issues that: (1) have 10+ events, (2) occurred within the last 14 days, (3) have a sufficient fixability score from Sentry's ML model.
- Issues that existed before Seer was set up are not processed automatically; they must be run by hand.
- **How far it goes** depends on two things: fixability confidence (higher confidence may go through more steps) and the project's cap. Stopping points: *Stop after Root Cause*, *Stop after Plan*, *Stop after PR Drafted*. The cap wins even for very high confidence.
- Org-level kill switch: disabling code generation removes "Create PR" and stops anyone enabling "Allow Root Cause Analysis to create PRs by Default"; Sentry then never pushes code (chat snippets and your own coding agents are unaffected).

**PR iteration and handoff**
- After opening a PR, Seer can update it in response to failing CI ("Auto-Iterate on PRs", per project, GitHub only) and to feedback from humans (`@sentry` comments, write access required) or review bots (inline comments required). Automated CI attempts are limited to avoid an endless loop.
- Handoff: Seer always does root cause and plan itself; at code generation it can pass the root cause and plan as a structured prompt to Claude Code, Cursor Cloud Agent or GitHub Copilot cloud agent (GitHub only).
- Slack (early adopter): new-issue alerts carry a "Fix with Seer" button.

**Deduplication before the agent: issue grouping**
- Every event gets a fingerprint; same fingerprint = same issue. Default order: custom fingerprint, then in-app stack trace frames, then exception type/value, then message. Grouping algorithm versions apply only to new events.
- **AI-enhanced grouping:** when default fingerprinting produces a new hash, Sentry embeds the error message and in-app frames with a transformer embedding model, compares against the project's existing error embeddings, and merges the new error into an existing issue if it is within a configured similarity threshold. It never splits fingerprint-grouped issues and skips fully custom fingerprints. Merges are visible under "Merged Issues" and can be undone; unmerged pairs are not regrouped later.
- Humans can also merge issues, write fingerprint rules and stack-trace rules, or fingerprint in the SDK.

**Budget**
- Seer is billed separately from other usage. Current docs: per active contributor (2+ PRs on a Seer-enabled repo; `[bot]` accounts excluded, but on GitLab PRs created by Seer count). From 2026-12-08: usage-based credits with a "Seer Wallet" and a **daily spend limit**.

**Guest post (Dan Mindru, indie maker / consultant)**
- Argues that cheap agent fixes change bug economics: low-priority bugs that would never beat a feature in prioritisation can now be fixed.
- Sorts bugs into three classes: "friendly" (isolated, reproducible, a few lines, unit test), "grumpy" (multi-file, needs an environment to verify), "punk" (not isolated, needs production data or history).
- Friendly bugs: set the stopping point to "Stop after PR drafted"; result is a small PR every few days, merged if checks are green, which also closes the Sentry issue.
- Grumpy bugs: Seer cannot verify fixes (no dev server, no database), so hand off to a cloud coding agent that can run tests and exercise the flow; he estimates 80–90% of bugs fixed this way (his own estimate).
- Punk bugs: keep a human in the loop via the Sentry MCP server; the human supplies business history. He explicitly rules out giving AI access to production.
- Cautionary anecdote: a colleague enabled the Cursor handoff; a PR arrived with no link back to Sentry or the agent chat, the author did not know where it came from, and merged it from his phone at the dentist. Provenance on agent-raised PRs matters.

## Key quotes
1. "Sentry waits until the issue has captured at least 10 events to ensure it's worth investigating." (Autofix docs, When Autofix Runs Automatically)
2. "Your automation settings decide the stopping point." (Autofix docs, How Far Autofix Goes)
3. "it only attempts to group new issues and will never split up issues that were grouped by fingerprint." (Issue Grouping docs, AI-Enhanced Grouping)
4. "You don't get spammed with PRs." (Mindru, Friendly bugs)
5. "if the agent can't verify, the task is not done." (Mindru, Grumpy bugs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: autonomous lanes are started by events such as alerts and CI failures | Seer starts from production error issues, gated by event count, recency and fixability | ✅ confirmed (and adds the admission gate) |
| F-006: a model can only push a change up to more review, never down | Here a model score (fixability) decides how far automation goes, but only *below* a human-set cap | ⚠️ differs in detail: the model moves work within a ceiling the human sets, never above it |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** an observer may raise a bug item only for a *grouped, recurring, recent* signal (event-count and recency thresholds), with a root-cause write-up that links to code lines and telemetry. Adopt Seer's evidence bundle (events, trace, logs, code links, reproduction context) as the minimum for a maintenance-lane item.
- **(b) Dedupe and noise control:** dedupe at the signal layer *before* the agent runs (fingerprint, then embedding similarity merge into an existing item), so the agent works on issues, not events. Make merges visible and reversible, and remember "do not merge" decisions.
- **(c) Prioritisation and budgets:** use a "fixability" (actionability) score as an admission filter, plus a daily spend limit. Pre-existing backlog is not auto-processed; it needs an explicit human pass.
- **(d) Human triage and approval:** a per-project **stopping point** set by a human (root cause → plan → draft PR) is a clean way to express how much autonomy the maintenance lane has; it maps onto F-006 lanes and F-003's "same gates, never self-approved". Seer never merges.
- **(e) Routing into lanes and tiers:** "friendly / grumpy / punk" is a usable routing heuristic: friendly → lane B with draft PR; grumpy → hand off to an executor with a real environment; punk → human-led session (lane C). Every agent-raised PR must carry a link back to its source signal and run (the dentist anecdote).
