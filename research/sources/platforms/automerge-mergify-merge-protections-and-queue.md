# Mergify: Merge Protections, auto-merge conditions, queue rules, two-step CI and Direct Merge

> **Source record**
> - **ID:** S-127
> - **Author / org:** Mergify
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs)
> - **URL:** https://docs.mergify.com/merge-protections/auto-merge (+ https://docs.mergify.com/merge-protections/custom-rules, https://docs.mergify.com/merge-protections/examples, https://docs.mergify.com/merge-protections/builtin, https://docs.mergify.com/merge-queue/rules, https://docs.mergify.com/merge-queue/priority, https://docs.mergify.com/merge-queue/two-step, https://docs.mergify.com/merge-queue/direct-merge, https://docs.mergify.com/workflow/actions/review; read as `.md` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for auto-merge, custom rules, examples, queue rules (config table), review action and Direct Merge; priority, two-step and built-in protections read in their main sections
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Mergify expresses "when may this PR merge, and does a machine merge it" as declarative YAML in `.mergify.yml`. **Merge Protections** are path/label/author-scoped rules (`if` → `success_conditions`) that report one required check; **`auto_merge_conditions`** says which PRs Mergify merges (or queues) the moment every protection passes; **queue rules** route PRs to different queues with separate conditions for entering the queue and for merging; **priority rules** order them. Two mechanisms aim directly at doing less work per merge: **two-step CI** (cheap checks on every push, expensive suites only in the queue, batched) and **Direct Merge** (skip queue CI when the base branch has moved only in scopes the PR doesn't touch). Mergify itself has no AI approval judgment; it is the deterministic plumbing that an AI verdict (as a label or a check) would plug into.

## Detailed notes

**Merge Protections (custom rules)**
- Each rule: `name`, optional `description`, `if` (conditions that activate it), `success_conditions` (all must hold). Active rules that fail make the overall "Mergify Merge Protections" check fail; a condition that can still turn true on its own (a running check, a time window) leaves it pending instead. Inactive rules are ignored.
- Same condition language as Mergify's workflow rules: `base = main`, `files ~= ^src/`, `label = security-reviewed`, `author = @security-team`, `check-success = ci/build`, `#approved-reviews-by >= 1`, regexes on title, etc.
- Documented recipes: design review label required for `ui/` changes; `security-reviewed` label required when touching `auth/`, `secrets/`, `encryption/`; changelog required when touching a package; minimum title length; linked issue for features; block a named bot unless `automation-approved` label.
- Built-in protections: Depends-On (wait for other PRs), Merge-After (time), and **Configuration changed**: a PR that edits the Mergify config must pass validation of the new config before it can merge.

**Auto-merge**
- `merge_protections_settings.auto_merge_conditions: true` merges every PR the moment its last success condition is met (or queues it if a merge queue is on). A list of conditions restricts the audience, e.g. `author = dependabot[bot]` (bot-only auto-merge) or `label = ready-to-merge` (label-gated).
- Behavior matrix: list + queue → matching PR is queued once protections and `queue_conditions` pass; list without queue → merged directly. Omitted → no automatic action; merge manually or with `@mergifyio queue`.
- Without a queue, auto-merge acts only if at least one protection rule applies (no rule → nothing to evaluate → nothing merged): a fail-closed default.

**Queue rules and priorities**
- Multiple named queues (e.g. `urgent`, `default`, dependencies vs. features); a PR enters the first queue whose `queue_conditions` match; no fallback queue.
- `queue_conditions` (to enter) vs. `merge_conditions` (to merge from the front), which is how two-step CI is built. Every queue also injects GitHub branch-protection/ruleset requirements and applicable merge protections.
- Per-queue knobs: `batch_size` (1–128 or dynamic `{min,max}`), `batch_max_wait_time`, `batch_max_failure_resolution_attempts` (batch splitting to find the culprit), `max_checks_retries` (for flaky CI), `checks_timeout` (`auto` = p95 of recent queue CI runtime plus margin), merge method, bot accounts.
- `priority_rules`: up to 50 rules assigning `low/medium/high` or 1–10,000 by condition; unmatched PRs get `medium`.

**Two-step CI and Direct Merge**
- Two-step CI: preliminary tests (lint, unit, compile) on every PR push; pre-merge tests (integration, end-to-end, performance) only when the PR enters the queue; batching runs the expensive suite once per batch (the doc's example: 5 PRs × 30 min → 30 min instead of 2.5 h).
- Direct Merge: when a PR reaches the front, if it already contains the base tip, or is behind only by queue merges in other **scopes** (declared monorepo areas), Mergify merges it with no queue CI run, because "testing it again proves nothing".

**Automated review action**
- The workflow `review` action can post `APPROVE` / `REQUEST_CHANGES` / `COMMENT` when conditions hold, e.g. approve once named checks pass, or approve Dependabot PRs to satisfy a required-review count. On a merged PR only `COMMENT` posts, and the action still reports success ("a green check there is not proof that a review was posted").

## Key quotes
1. "Mergify merges the pull request the moment its last success condition is met, whichever one that is." (Auto-Merge, figure caption)
2. "With no rule whose `if` conditions match, there are no `success_conditions` to evaluate and nothing is merged." (Auto-Merge, Constraints)
3. "This separation lets you schedule PRs early (e.g. based on labels) while still enforcing stricter checks before merge." (Using Queue Rules, Queue vs. merge conditions)
4. "When that state has not meaningfully changed for this particular pull request, testing it again proves nothing" (Direct Merge)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: "CI and path rules set the tier" (I-011) | Merge Protections do exactly this: path/label/author `if` → required evidence (labels, checks, approvals), reported as one check | ✅ confirmed as a mechanism |
| F-003: collisions are a design problem; controller merges in batches (S-059) | Queues, batching with culprit search, scopes and Direct Merge are Mergify's answer to merge collisions at volume | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** separate three questions as Mergify does: *what evidence does this path need* (protections), *who merges once evidence is complete* (`auto_merge_conditions`), and *in what order* (queues, priorities). An AI risk verdict should enter as just one more piece of evidence (a label or check), never as the merge mechanism itself. Copy the fail-closed defaults: no applicable rule means no auto-merge; config changes must validate before merging.
- **(b) Learning criteria:** Mergify itself does not learn; but `checks_timeout: auto` (derived from p95 runtime) and flaky-test quarantine show the kind of *self-calibrating thresholds* a factory can learn from its own history without human input.
- **(c) Sustainable review:** two-step CI and Direct Merge reduce machine cost per merge, which matters when agents open many PRs; label-gated auto-merge (`ready-to-merge`) gives humans a one-action "approve and ship" that the queue then finishes.
