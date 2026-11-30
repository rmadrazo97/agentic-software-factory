# Datadog Bits AI SRE ("Bits Investigation"): automatic investigations and rate limits, Bits Remediation and Guardrails, Bits Code automations

> **Source record**
> - **ID:** S-281
> - **Author / org:** Datadog (docs.datadoghq.com)
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs, retrieved 2026-11-29)
> - **URL:** https://docs.datadoghq.com/bits_ai/bits_ai_sre/ (+ https://docs.datadoghq.com/bits_ai/bits_ai_sre/investigate_issues/, https://docs.datadoghq.com/bits_ai/bits_ai_sre/configure/, https://docs.datadoghq.com/bits_ai/bits_remediation/, https://docs.datadoghq.com/bits_ai/bits_remediation/guardrails/, https://docs.datadoghq.com/bits_ai/bits_code/, https://docs.datadoghq.com/bits_ai/bits_code/setup/, https://docs.datadoghq.com/bits_ai/bits_code/automations/; read as `.md` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for investigate issues, remediation, guardrails, Bits Code overview and automations; configure and setup read for rate limits, notification routing and auto-push sections only
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Datadog's Bits AI SRE (now documented as "Bits Investigation") is an SRE agent that starts work on its own when a monitor enters the alert state, writes an evidence-backed root cause (or says "inconclusive"), and proposes next steps: a code fix, a triage action (Slack message, incident, page, Jira ticket, work item) or an infrastructure action. It shows three layers of control that map directly onto Q25. **Volume:** automatic investigations are rate limited per monitor (default one per 24 hours), per organisation, and by a hard 20-per-15-minutes ceiling. **Authority:** admin-defined *guardrails* say, per action and resource, whether Bits may Allow, must Ask named approvers, or is Denied (recommend only); the strictest guardrail wins. **Code:** Bits Code opens PRs (optionally only drafts, optionally only for code-only inputs), "never auto-merges", and its scheduled or signal-triggered automations have a "max runs per period" cap and one session and one PR per finding.

## Detailed notes

**What triggers the agent**
- Manual: from a monitor alert, Slack (`@Datadog Investigate this alert`), Synthetic test, RUM, Error Tracking (preview), or a free-text prompt.
- Automatic: toggle Auto-Investigate per monitor (or bulk). Fires only on transition to **alert**; warn, no-data, renotifications and test notifications do not trigger it. Not configurable through the API or Terraform.
- Supported monitor types listed (metric, anomaly, forecast, integration, outlier, logs, APM metrics, composites with conditions, SLOs, Synthetics, RUM). Composite and metric/log monitors need a `service` tag or service grouping to count for automatic runs.

**Evidence**
- Loop of hypothesis → query telemetry → refine. Data: metrics, traces, logs, dashboards, events, change tracking, source code (GitHub), Watchdog, RUM, error tracking, network path, DB monitoring, profiler; third-party (Grafana, Dynatrace, Sentry, Splunk, ServiceNow, Confluence) in preview.
- Ends with either a clear, evidence-backed conclusion or **inconclusive** when the data cannot support a defensible conclusion.
- Two views: Investigation Steps (live reasoning record) and Hypothesis Tree. A Reports tab tracks investigations by monitor, user, service and team, and mean time to conclusion.

**Rate limits (volume control)**
- Limits are on *automatic* investigations in a rolling 24-hour window; manual investigations remain available after a limit is hit.
- Per-monitor limit: default one automatic investigation per monitor per 24 hours.
- Organisation limit: optional total per 24 hours.
- Hard ceiling: at most 20 automatic investigations per 15 minutes per org, even when the org limit is off.
- Multi-alert monitors: each alerting group is its own investigation and counts against every limit (example: 12 groups alerting with a per-monitor limit of 5 → 5 investigated automatically).

**Where findings go (routing)**
- If the monitor already notifies `@slack`, `@case` or `@oncall`, findings are posted there automatically; MS Teams appends findings to notifications.
- Work Management: an `@case-{project}` handle on the monitor creates a work item, which can auto-open a linked Jira ticket or ServiceNow incident; Bits writes its findings to the work item, appended to Jira as a comment or to ServiceNow as a work note.

**Remediation and guardrails (who approves)**
- Next steps: code fix (via Bits Code), triage actions (Slack, Datadog/PagerDuty incidents, On-Call paging, work items, Jira tickets; prefilled from the investigation and run by a person from Next Steps), infrastructure actions (e.g. roll back a Kubernetes deployment).
- Infrastructure modes: manual recommendation (copy the command), one-click Approve (also from Slack), autonomous remediation (preview) when an Allow guardrail covers the action and resource; each autonomous action is posted to Slack if configured and recorded in Action History.
- **Guardrails:** per action + resource tags; types Allow / Ask (named teams, roles or users approve) / Deny (recommend only). No guardrail = recommend only. Overlaps resolve to the most restrictive (Deny > Ask > Allow). Tags must match exactly; no wildcards.
- **Verify resolution:** after an action, Bits checks whether the monitor returned to OK.
- **Action History:** auditable record with execution details, covering guardrail, initiator, and a link back to the investigation.

**Bits Code (PRs) and automations**
- Generates fixes from Datadog signals across products: APM recommendations, investigations, cloud cost recommendations, cloud security misconfigurations (IaC), error tracking, SAST/IaC/SCA vulnerabilities (individually or in bulk), flaky tests, profiler insights, Kubernetes remediations, sensitive data leaks in logs.
- Creates PRs from the repo's PR template, iterates on `@Datadog` comments and CI failures, keeps one status comment updated. Never auto-merges.
- **Auto-push** (off by default) lets it open PRs on its own; can be restricted to code-only workflows or require review when telemetry (untrusted runtime input) is involved, because telemetry can carry prompt injection. Datadog scans agent-generated code before pushing but says this is not foolproof.
- **Automations:** triggers = product finding, custom prompt, schedule (combinable, e.g. findings with a lookback window run every Thursday after a Wednesday deploy). Filters per product (e.g. SAST by repo, severity, rule, and "filter out findings identified as false positives by Bits AI"). **Set max runs** (e.g. 5 runs per week) to control the volume of PRs or Slack notifications. One finding = one session = one PR; findings cannot be batched into one session.
- Outputs: PR, draft PR, Slack message (to the owning service's channel from the Catalog, with a fallback channel). Admins choose whether PRs are authored by the `datadog[bot]` app or by the session creator.
- Templates include "Create PRs based on APM Recommendations" and "Fix frequent errors for a repo" (scan last 24 hours of logs, fix the most frequent error).

## Key quotes
1. "Default: Each monitor can trigger one automatic investigation per 24 hours." (Configure, rate limits)
2. "marks the investigation as inconclusive when the available data is insufficient to support a defensible conclusion." (Investigate issues, How Bits investigates)
3. "If no guardrail covers an action, Bits can recommend the action but can't run it." (Guardrails)
4. "Bits Code never auto-merges PRs or MRs." (Bits Code overview)
5. "Each finding that triggers an automation must have its own session, and related pull or merge request." (Bits Code automations, product finding trigger)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 / F-003: lane B (maintenance) is read-only in production by default | Investigations query telemetry; any infrastructure action needs a guardrail, and with none Bits can only recommend (the docs don't use the word "read-only") | ✅ consistent (default deny, opt-in per action and resource) |
| F-003: questions go to a digest, or to on-call for urgent incidents | Findings are posted to the channel the monitor already notifies (Slack, case, on-call) | ✅ consistent |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** an SRE agent may raise an *investigation* only on an alert-state transition, and must end with an evidence-backed conclusion or an explicit "inconclusive". Only conclusive, code-related root causes become code-fix proposals. Adopt "inconclusive is a valid outcome" so agents do not invent work.
- **(b) Dedupe and noise control:** one automatic investigation per monitor per 24 hours; renotifications and warn states never trigger. Per-group counting for multi-alert monitors. A false-positive filter on scanner findings before automation.
- **(c) Prioritisation and budgets:** three nested rate limits (per source, per org per day, hard short-window ceiling) plus "max runs per period" per automation. This is the clearest vendor model for an observer **budget**; it complements I-010 (review budget as WIP limit).
- **(d) Human triage and approval:** Allow / Ask / Deny guardrails per action and resource, strictest wins, named approvers, every action in an audit log. Triage actions (tickets, pages) are proposed with prefilled content and run by a person. Restrict auto-push when the input is untrusted telemetry.
- **(e) Routing into lanes and tiers:** route findings to the owner's existing channel (Catalog owner → Slack; `@case` → work item → Jira). In our model: alert → lane B investigation → proposal item with the owning team as accountable human; code fixes go out as draft PRs into the normal F-006 tiers; infrastructure actions need an explicit guardrail. One finding per PR keeps review units small.
