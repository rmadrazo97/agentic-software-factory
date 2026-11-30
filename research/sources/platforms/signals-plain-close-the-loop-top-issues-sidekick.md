# Plain docs: Linear integration and "Close the loop" status, Top issues, Sidekick Agent (actions and approvals, in workflows), Connect Devin, and "AI and your data"

> **Source record**
> - **ID:** S-315
> - **Author / org:** Plain (customer-support platform; product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://www.plain.com/docs/product/integrations/linear ; https://www.plain.com/docs/product/platform/threads/statuses ; https://www.plain.com/docs/product/platform/top-issues ; https://www.plain.com/docs/product/agents/sidekick/actions-and-approvals ; https://www.plain.com/docs/product/agents/sidekick/in-workflows ; https://www.plain.com/docs/product/agents/third-party/devin ; https://www.plain.com/docs/product/security/ai-and-your-data (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the seven pages read (on the Devin page the embedded sample payload, preflight script and prompt were not rendered in the `.md` export; the Jira and GitHub integration pages and the workflow-library page "suggest a reply when linked work is done" were not read: the latter returned 404)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-313 (Linear Customer Requests, which Plain populates), S-171 (Devin intake), S-328 (Plain and Pylon "close the loop" statuses, recorded in parallel; this record adds Top issues, Sidekick approvals and workflows, the Devin connection and AI data handling).

## Summary
Plain is a support tool built around **threads**. Support staff (or Plain's own agent) link a thread to a Linear, Jira or GitHub issue; when that issue is completed or canceled, the thread moves by itself to a dedicated **"Close the loop"** status, so following up with the customer becomes a queue rather than something to remember. Linked threads are counted per issue in **Top issues**, ranked by number of threads, with a breakdown by customer tier and the companies asking. The **Sidekick Agent** can search for a matching issue and link it or create one, but writes are split into "runs directly" and "requires approval" by reversibility, and creating or changing a tracker issue requires approval in chat. External coding agents such as **Devin** plug in as *internal* agents that investigate the codebase and answer the team in a thread discussion and, per Plain, never message the customer.

## Detailed notes

### Linear integration and closing the loop
- Connect a Linear workspace; from any thread use the Thread links panel (or `i`) to create a Linear issue (optionally from a Linear template) or link an existing one.
- "When the Linear issue is completed or canceled, the thread automatically moves to Close the Loop." The statuses page defines it as a thread linked to a known issue that has been resolved, moved automatically so the team can follow up with the customer.
- If Linear Customer Requests is on, linking a thread creates a Linear Customer and a Customer Request (S-313).
- API: `createThreadLink` can link a Linear issue to a thread from a machine-user key (scopes `threadLink:create`, `threadLink:read`), for automation that opens issues without manual steps.
- Troubleshooting note: if the Plain app in Linear is restricted to some teams, status changes for other teams' issues are silently not delivered, so threads never reach Close the loop. (A practical failure mode for any loop-closing automation.)

### Top issues (dedupe by linking, count by thread)
- Ranks Linear or Jira issues by the number of linked support threads; per issue it shows the count, a breakdown by tier, and the companies asking. A thread counts once linked from the thread detail panel. Intended for sprint planning, escalation and arguing priority with the product team.

### Sidekick Agent: actions and approvals
- Every action is classed as **runs directly** or **requires approval**, by reversibility and impact. On approval-required actions the agent shows confirm/deny controls (also usable from Slack).
- In Plain, runs directly: assign, label, priority, rename, set fields, add an internal note (never visible to the customer), **link a thread to a Linear/Jira issue**, help-center drafts. Requires approval: change status (e.g. done), escalate, merge threads, lock, mark spam, change tier.
- In connected tools: Linear: comment and link run directly; **create/update an issue or change its state requires approval**. Similar splits for Jira, Sentry, Notion, HubSpot, Attio, incident.io. Observability plugins (Datadog, Grafana, Sentry, PostHog, LaunchDarkly) are read-only.
- Example: "escalate to engineering" creates a linked issue pre-filled with context from the thread, logs and error data, and waits for approval. "Trace this error" reads logs, Sentry and Slack; reading is always automatic.
- Custom agents use the same approval cards and decide which of their own actions need one.

### Sidekick Agent in workflows
- Two steps: **Start Agent discussion** (uses the workspace approval rules; ends the workflow; the team continues the discussion) and **Sidekick Agent action** (runs a prompt with the tools selected for that step **without asking for approval**, even tools that normally require it; the workflow waits for completion and fails if the agent cannot complete).
- Example prompt from the docs: search Linear for an existing issue matching the bug report; if found, link it and add a note with its status; otherwise create one and add a note with the link (i.e. dedupe-then-create as a workflow step).
- Each AI workflow run costs 1–300+ credits depending on work and the configured effort.

### Connect Devin (third-party internal agent)
- Devin answers in **discussions** on a thread as an internal connected agent, investigates the codebase with its tools, and "never messages the customer".
- Wiring: a Plain connected agent (Internal Agent template) with its own API key stored as a Devin secret; a Devin managed webhook authenticated with a custom header secret and **deduplicated on Plain's event ID**; a Devin automation with a **preflight script** that only lets through events where a user writes in a discussion with Devin, configured to **start a new session per discussion**, and a **network policy** that must explicitly allow Plain's API host. Triggered from "Ask Agent" on a thread or by a workflow step.

### AI and your data
- With AI features on, thread content is sent to OpenAI and Anthropic (both listed as sub-processors in the DPA); Plain uses OpenAI's zero-data-retention program and states neither provider trains on the data. AI is on by default; an admin can turn it all off or per feature (suggested responses; thread titles, summaries and similar threads). Once disabled, no thread content from that feature reaches an AI provider.

## Key quotes
- "When the Linear issue is completed or canceled, the thread automatically moves to **Close the Loop**." (Linear integration)
- "It never messages the customer." (Connect Devin)
- "The Sidekick Agent never takes an irreversible action on its own." (Actions and approvals)
- "The tools you select run without asking for approval on each run, including tools that normally require approval in chat." (Sidekick Agent in workflows)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: autonomous lanes never approve their own gates; risk-tiered approvals | Plain tiers agent actions by reversibility (link = direct; create/close issue = approval), but workflow steps run pre-selected tools with no per-run approval, so the approval moves to workflow design time | ⚠️ differs (approval at configuration time, not per action, for automated runs) |

## Relevance to our framework
- **(a) Signals entering as requests:** the support tool stays the customer-facing system; the factory gets only a *link* plus agent-drafted context. Coding agents that touch customer threads are **internal-only** (answer staff, never the customer), run one session per discussion, behind a preflight filter and an explicit network allowlist: a ready pattern for "agent from support ticket" with blast radius limited.
- **(b) Dedupe and evidence:** dedupe = "search for an existing issue, link if found, create only if not", and **linking is cheap and automatic while creating is gated**. Priority = count of linked threads by tier and company (Top issues), so duplicates become evidence instead of noise.
- **(c) Trace and close the loop:** a **dedicated "close the loop" queue status** in the support tool, entered automatically when the linked issue completes, is the lightest loop-closer we found: no automatic customer message, a human follows up. Combine with S-322 (Linear Releases) so the trigger is the release, not the merge. Watch for silent breakage (integration scoped to some teams) and monitor that threads actually arrive in the queue.
- PII: thread content goes to model providers under a DPA with zero retention, with an admin kill switch. A client-facing factory needs the same per-feature switch and a named sub-processor list.
