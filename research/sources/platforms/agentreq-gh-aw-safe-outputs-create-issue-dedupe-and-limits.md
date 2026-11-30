# GitHub Agentic Workflows (`gh aw`): safe outputs for agent-raised issues (max, title prefix, dedupe, expiry, close-older, group-by-day), `noop`, staged mode and rate-limiting controls

> **Source record**
> - **ID:** S-282
> - **Author / org:** GitHub Next / GitHub (`github/gh-aw` repository documentation)
> - **Type:** platform/repository
> - **Date:** living docs; cloned at the commit of 2026-11-29
> - **URL:** https://github.com/github/gh-aw (files read: `docs/src/content/docs/reference/safe-outputs.md`, `rate-limiting-controls.md`, `staged-mode.md`, `work-queue.md`; published at https://github.github.com/gh-aw/reference/safe-outputs/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the intro, `create-issue`, `noop`, `request-continuation`, failure reporting and group-reports sections of safe-outputs, and for rate-limiting controls; staged mode and work queue read for their opening sections only. The other ~60 safe-output types were only scanned by heading.
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes plus short quotes (license: MIT, which would permit more)

## Summary
`gh aw` is the most detailed public specification of **how an agent may raise an issue** without flooding a tracker. The agent runs read-only and can only *request* writes through typed "safe outputs"; a separate permission-scoped job validates and applies them. For `create-issue` the workflow author declares the envelope: a title prefix and labels that mark the issue as agent-made, a per-run `max` (default 1), title deduplication (exact or by edit distance, checked within the run and against open and recently closed issues), label-based dedupe, auto-expiry, "close older issues" so only the latest report stays open, "group by day" so frequent runs append comments to one issue, and grouping under a parent issue. If nothing needs doing the agent must call `noop`, so silence is never mistaken for success. Staged mode previews every write before it is enabled, and bot-created issues do not trigger other workflows, which prevents agent loops.

## Detailed notes

**Separation of request and execution**
- The agent requests actions as structured output; separate jobs with scoped permissions apply permitted requests. This supports validation, audit and per-operation limits.
- `safe-outputs.authorization` can require an external authority's permission before protected outputs run; missing config or a denied decision blocks them.
- If no `safe-outputs` are configured, `create-issue` is enabled anyway with conservative defaults: `max: 1`, labels and title prefix set to the workflow ID. It can be disabled with `create-issue: false`.

**`create-issue` envelope (what the agent may raise)**
- `title-prefix` and `labels` mark agent-raised items; `assignees` (may include `copilot`); `max` issues per run (default 1).
- `allowed-fields` restricts which issue fields (e.g. Priority, Iteration) the agent may set; `planning-status` / `allowed-statuses` restricts the initial status to open categories (backlog, planned, started); closing needs a separate authorised operation.
- Body must be 20–65,000 characters. Optional **artifacts** (plan, link, HTML, generic) attached to the issue, max 10 per issue and 1 MB each by default; oversized bodies are rejected, not truncated; files are read by an unprivileged backend with a path denylist.
- `blocked_by` dependencies; repositories must be in `target-repo` / `allowed-repos`.
- Every item carries a hidden `gh-aw-workflow-id` marker, so all items from a workflow are searchable; a footer marks AI-generated content (can be hidden while keeping markers).

**Dedupe and lifecycle**
- `deduplicate-by-title`: `true` (exact after normalisation) or an integer edit distance (0–100). Checked at the tool call (agent gets immediate `duplicate_dropped` feedback) and at apply time (within run, open issues, and issues closed recently). Drops are logged with the matched title, distance and source.
- `deduplicate-by-labels`: drop if an existing issue has all listed labels; combined with title dedupe as AND; covers open issues and those closed in the last 30 days.
- `expires`: auto-close after e.g. `7d`, `2w`; a generated maintenance workflow runs at a frequency derived from the shortest expiry.
- `close-older-issues`: after a new issue is created, close up to 10 older open issues from the same workflow as "not planned" with a link to the new one; for recurring reports where only the latest should stay open.
- `group-by-day`: if an open issue from the same workflow was created today (UTC), post the new content as a comment instead (does not consume a `max` slot).
- `group: true`: children become sub-issues under a parent (up to 64 per parent).

**`noop` and other diagnostics**
- `noop` must be called when no action is needed; otherwise the run "fails silently with no output" (the docs call this the top runtime failure mode). Up to 2 `noop` calls by default; placeholder messages like "test" are ignored. No-op runs can be tracked in a single `[aw] No-Op Runs` issue.
- `request-continuation` (opt-in, default max 1) records remaining work beyond the run's budget without dispatching anything.
- `report-missing-tool` / `report-missing-data` let the agent say what it lacked.
- Failures are reported as issues by default (opt out per workflow or by category), with diagnostics but no raw logs (secrets risk); `group-reports` puts failed-run reports under one parent issue.

**Rate-limiting controls (runaway prevention)**
- Bot non-triggering: items created via safe outputs by `github-actions[bot]` do not trigger other workflows.
- Concurrency per workflow and per engine; agent step timeout 20 minutes by default; `stop-after` for time-boxed workflows.
- Default max 1 for `assign-to-agent`, `assign-to-bot`, `dispatch-workflow`, to keep growth linear; hardcoded delays (10 s between agent assignments, 5 s between dispatches).
- Manual review gates via GitHub Environments with required reviewers (e.g. for production dispatches).
- A daily AI-credits guardrail can block agent start-up (mentioned under steering issues).

**Staged mode and work queue**
- `staged: true` replaces built-in writes with a preview in the run summary; the docs stress it is not a sandbox for custom jobs or external MCP servers.
- Native work queue (`tools.work-queue`): Git-backed, priority-then-FIFO with dependencies, `pending_limit` (default 4,096 available+claimed items per pool), `concurrency`, `max_attempts` (default 3), per-fairness-key limits; agents get a read-only snapshot, never queue-write credentials.

## Key quotes
1. "Safe outputs separate action requests from execution" (safe-outputs.md, intro)
2. "**`noop` MUST be called when no GitHub action is needed.**" (safe-outputs.md, No-Op Logging)
3. "`create-issue` is automatically enabled with conservative defaults (`max: 1`, labels and title-prefix set to the workflow ID)." (safe-outputs.md, intro)
4. "Without limits, one workflow could spawn three agents, each spawning three more, creating exponential growth." (rate-limiting-controls.md)
5. "When a workflow creates an issue or posts a comment via safe outputs, it won't trigger other workflows - preventing infinite loops." (rate-limiting-controls.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-041: agent jobs are read-only and sandboxed by default; writes go through validated safe-outputs jobs with scoped permissions | Same, with per-type limits and optional external authorization | ✅ confirmed |
| F-001 / I-028: observer agents propose and never apply factory changes | Agents can only request typed outputs; applying is a separate permissioned job, and closing or status changes need separately authorised operations | ✅ consistent (mechanism for "propose, don't apply") |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** define a typed "raise item" output per agent role with a schema: title prefix and labels marking origin, body length bounds, attached artifacts (plan, links, evidence files), allowed fields and allowed initial statuses (backlog only). The agent never sets priority or closes items unless the envelope allows it.
- **(b) Dedupe and noise control:** adopt title edit-distance plus label dedupe against open *and recently closed* items, with feedback to the agent at tool-call time; "close older" for recurring reports; "group by day" for frequent observers; a parent issue per batch; auto-expiry for items nobody picks up. A provenance marker on every agent-raised item.
- **(c) Prioritisation and budgets:** per-run `max` (default 1), linear-growth caps on agent-spawns-agent, daily credit guardrail, a queue with `pending_limit` per pool. Mandatory `noop` so "nothing found" is an explicit outcome and quiet observers are visible.
- **(d) Human triage and approval:** staged (preview) mode before an observer's writes are switched on, which is exactly I-020 shadow-then-promote; environment-gated approvals for sensitive outputs; external authorization hooks.
- **(e) Routing into lanes and tiers:** raised items land in backlog status with origin labels; the human triage step (F-008) promotes them into a lane. Bot-created items must not trigger other agents automatically, which prevents observer → executor loops without a human in between.
