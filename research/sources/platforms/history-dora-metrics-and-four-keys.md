# DORA's software delivery performance metrics (dora.dev guide) + Four Keys (dora-team/fourkeys) README and METRICS.md

> **Source record**
> - **ID:** S-252
> - **Author / org:** DORA (DevOps Research and Assessment, Google Cloud); guide page by Nathen Harvey; Four Keys by the DORA team
> - **Type:** platform documentation + repository (folder: `platforms/`)
> - **Date:** guide "Last updated: January 5, 2026"; Four Keys repository marked "not currently maintained"
> - **URL:** https://dora.dev/guides/dora-metrics/ ; https://github.com/dora-team/fourkeys (README.md, METRICS.md and `queries/incidents.sql` read from a shallow clone)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ guide read in full; Four Keys README read in full and METRICS.md read through the deployment frequency and lead time sections. The linked "history of DORA's metrics" page was not read
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Four Keys: Apache-2.0; dora.dev guide: notes only)

## Summary
DORA now defines **five** software delivery metrics in two groups: **throughput** (change lead time, deployment frequency, failed deployment recovery time) and **instability** (change fail rate, deployment rework rate). The guide says to apply them per application or service, never as targets, never as a single metric and never to rank teams, and to start with a baseline before improving; its main improvement lever is smaller batches. Four Keys is DORA's open-source (now unmaintained) reference pipeline that derives the original four metrics from GitHub/GitLab webhooks, deployments and incident-labelled issues, with SQL that shows exactly how commits, deployments and incidents are linked.

## Detailed notes

### The five metrics (dora.dev guide)
- **Throughput:** change lead time (commit to version control → deployed in production); deployment frequency (deployments per period or time between them); failed deployment recovery time (time to recover from a deployment that needs immediate intervention).
- **Instability:** change fail rate (share of deployments needing immediate intervention, e.g. rollback or hotfix); deployment rework rate (share of deployments that are unplanned and caused by a production incident).
- The metrics are leading indicators of organisational performance and well-being and lagging indicators of delivery practices. DORA's research finds speed and stability correlated, not traded off.
- They apply to any stack, but best to one application or service at a time.

### Pitfalls (guide)
- Setting metrics as goals (Goodhart's law), relying on one metric, using industry as an excuse, comparing very different systems, siloed ownership of metrics, competing between teams, and over-investing in measurement (start with conversations, the DORA Quick Check, or an existing tool).

### Improvement loop (guide)
- Reduce batch size: smaller changes are easier to reason about, move faster and are easier to recover from.
- With the cross-functional team: set a baseline, discuss friction, commit to fixing the biggest constraint, plan with leading indicators (e.g. code review duration, test quality), do the work, check progress, repeat.

### Four Keys implementation
- Events (PRs, pushes, issues, deployments) arrive by webhook, go through Pub/Sub into BigQuery, and SQL views derive three tables: `changes`, `deployments` (successful only; many changes per deployment), `incidents`. A Grafana dashboard shows daily values and a 90-day bucketed view.
- Definitions used: deployment frequency bucketed Daily/Weekly/Monthly/Yearly from the median days per week with deployments over three months; lead time = **median** time from commit to production deployment; time to restore = median time from the deployment that caused a failure to closing the incident; change failure rate = failures / deployments.
- Incidents are GitHub/GitLab issues labelled `Incident` (or PagerDuty events); the incident is linked to the causing change by a `root cause: <sha>` string in the issue body.
- Colour bands roughly follow the 2019 State of DevOps elite/high/medium/low ranges (e.g. change failure rate under 15% green, 16–45% yellow, over 45% red).
- Caveats: works for projects that deploy (not libraries that only release); **squash merging breaks the link** between trunk commits and branch commits, so lead time per commit cannot be measured; event classification is meant to be adapted by editing the SQL views.

## Key quotes
1. "The amount of time it takes for a change to go from committed to version control to deployed in production." (dora.dev, Throughput: change lead time)
2. "Setting metrics as a goal." (dora.dev, Common pitfalls)
3. "Teams should make each change as small as possible to make the delivery process fast and stable." (dora.dev, Next steps)
4. "Make sure you don't use \"Squash Merging\" in Git when merging back into trunk." (Four Keys README, note; Apache-2.0)
5. "The median amount of time for a commit to be deployed into production." (Four Keys README, Lead Time for Changes)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding 1b: "lead time, change size and revert rate at onboarding are the 'before' numbers" | DORA defines lead time from commit to production deploy (needs deploy events, not just git), and five metrics; revert rate is not a DORA metric, the closest are change fail rate and deployment rework rate | ⚠️ refine: lead time needs deployment data; use change fail rate / rework rate alongside a git-only revert rate |
| F-003: review capacity caps throughput; PR-to-merge time rose after agent adoption (S-079) | DORA suggests leading indicators such as code review duration next to the five metrics | ✅ consistent: measure review time as a leading indicator |

## Relevance to our framework
- **(a)–(d) in brief:** (a) the delivery baseline is part of the onboarding report; (b) one baseline per `apps` entry, deployment events located from the detected CI; (c) a cross-app change's lead time is measured to the last app's deployment; (d) DORA states the metrics apply to any stack.
- **Baseline at onboarding, per app:** compute what git and the forge can give without new instrumentation: change size distribution (lines, files), PR open-to-merge time, review wait time, merge frequency to the default branch, and a revert/hotfix rate from commit messages and reverts; if deployment events exist (tags, releases, CI deploy jobs), add change lead time, deployment frequency and change fail rate. The report must say which metrics were not computable and why (no deploy data, squash merges), never invent them.
- **Use as the "before" for proving value (Q15), not as targets:** store the baseline in `.factory/context/generated/` and recompute monthly in the maintenance lane; report trends per app, never rankings across clients or teams, following DORA's pitfalls.
- **Skills:** the change-planning skill follows the batch-size lever: small PRs by default. Fix-the-bad-practices findings (e.g. lead time dominated by review wait) become readiness gaps with proposed fixes.
- **Policy:** detected merge strategy matters: if the client squash-merges, per-commit lead time is lost, so the factory should measure from PR open/merge instead, a detail for the history skill rather than a manifest field.
- **Multi-app:** metrics are per application or service by DORA's own rule, which matches our `apps` map: one baseline per app, never blended.
- **Fit with `.factory/`:** no new kind; a `core:delivery-baseline` skill reading git, the forge API and CI deploy events, writing a generated facts file and a section of the onboarding PR.
