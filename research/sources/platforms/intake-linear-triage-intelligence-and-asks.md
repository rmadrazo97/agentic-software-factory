# Linear docs: "Triage", "Triage Intelligence" and "Linear Asks"

> **Source record**
> - **ID:** S-173
> - **Author / org:** Linear (product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://linear.app/docs/triage ; https://linear.app/docs/triage-intelligence ; https://linear.app/docs/linear-asks (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the three pages read (screenshots and the embedded video not inspected; the linked Slack/email/web-form Asks subpages were not read)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-082 (Linear assigning and automated delegation to agents in triage) and S-089 (Linear agent platform). This record covers the **intake and classification** side: how requests enter, get enriched and get accepted, declined or sent back for more information.

## Summary
Linear models intake as a **Triage inbox** that sits outside the team's normal workflow: issues created by integrations (Slack, Sentry, support tools), by people outside the team, or via **Asks** land there first. A triager can accept, decline, mark as duplicate, or snooze, and the documented way to ask for more information is to comment and leave the issue in Triage. Three automation layers sit on top. **Triage Rules** are ordered, deterministic if-then rules on issue properties. **Triage Intelligence** has agentic models compare each new issue with workspace history and suggest team, project, assignee and labels plus duplicates and related issues, with visible reasoning. Per team and per property, each suggestion can be shown, hidden or auto-applied. **Triage responsibility** rotates a human owner. **Asks** turn Slack messages, emails and web forms into Triage issues with optional structured fields and templates, keeping the requester's thread synced.

## Detailed notes

### Triage (inbox and actions)
- Triage is "a special inbox for your team", an opportunity to "review, update, and prioritize issues before they are added to your team's workflow".
- Issues default to Triage when created by an integration (e.g. Slack, Sentry), inside the Triage view, or by members outside the team; team templates can override this.
- Actions: accept (optional comment, moves to the default status), decline (Canceled + optional explanation), mark as duplicate (merges attachments and customer requests into the canonical issue), snooze (until a chosen time or new activity).
- "To ask for more information from the user who created the issue, comment on the issue and keep it in Triage or snooze it until you're ready to take an action."
- Teams can require priority to be set before an issue leaves Triage. Triage issues are excluded from normal views by default.

### Triage automation
- **Triage Rules:** configured conditions on filterable properties trigger updates to team, status, assignee, label, project and priority; executed top-down; moving to another team applies that team's rules too; conflicts are surfaced in the UI.
- Docs suggest combining rules with **custom Asks fields** "to create a scalable system to intake issues from Slack. Users fill out what they know and automations send the issue to the right team or assignee."
- **Triage responsibility:** named members get notified or auto-assigned in rotation (skipping inactive or out-of-office members; no workload balancing); can follow PagerDuty, OpsGenie, Rootly or incident.io schedules.

### Triage Intelligence (Business and Enterprise plans)
- Issues are "analyzed by agentic models"; every new Triage issue is assessed against workspace data to suggest properties (teams, projects, assignees, labels) and relationships (duplicates, related issues).
- Per team, each property type can be **shown, hidden or auto-applied**, optionally filtered to specific values; sub-teams inherit and can override.
- Duplicate/related detection on strong semantic similarity, with hover-over reasons.
- **Additional guidance** text can refine behaviour at workspace, team or sub-team level, "best used reactively" when suggestions are persistently wrong; the most local guidance weighs most.
- Reasoning for each suggestion is viewable. Generation takes 1–4 minutes per issue, a deliberate trade-off for quality. "Find Suggestions" can be run on issues outside Triage.

### Linear Asks
- Turns internal requests (bug reports from non-technical colleagues, IT/access requests, ops/HR requests, feedback and feature requests) into Linear issues.
- Three intake surfaces: **Slack** (messages or `/ask`; issues start in the team's Triage; synced comment thread with Slack), **email** (subject → title, body → description; synced thread), **web forms** (IdP sign-in; Enterprise only).
- Shared concepts: one workflow whatever the source; synced requester conversations; **templates** standardise intake and set default properties; Asks fields (structured inputs) on Business and Enterprise.

## Key quotes
1. "Triage offers a opportunity to review, update, and prioritize issues before they are added to your team's workflow." (Triage, Overview; typo in original)
2. "To ask for more information from the user who created the issue, comment on the issue and keep it in Triage" (Triage, Take actions)
3. "Users fill out what they know and automations send the issue to the right team or assignee." (Triage, Triage rules)
4. "customize whether issue property suggestions appear, are hidden, or are auto-applied for different property types." (Triage Intelligence, suggestion behavior)
5. "This is best used reactively (for example, if you're seeing persistent suggestion themes that are incorrect) rather than as part of initial configuration" (Triage Intelligence, Refine suggestion behavior)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / S-082: triage rules can set the accountable human and delegate to an agent | Triage Rules update team, status, assignee, label, project and priority; Triage Intelligence suggests them; delegation itself is documented in S-082 | ✅ consistent |
| Brief (Q1) lists "Linear triage + agent delegation" | Confirmed: a dedicated pre-workflow inbox with rules, AI suggestions and rotating human responsibility | ✅ confirmed |

## Relevance to our framework
- **(a) Classifying requests:** put every incoming request into a **Triage state outside the build workflow** until it is classified. Layer deterministic rules first (customer, label, source), then model suggestions with visible reasoning, and let each property be shown, hidden or auto-applied per team. That gives a per-client dial from "suggest only" to "auto-classify".
- **(b) How much to ask:** Linear's "ask for more information" is a comment that keeps the item in Triage. The factory equivalent: a request that lacks what its class needs stays in Triage with targeted questions in the requester's own channel (synced Slack/email thread), and only moves on once answered. Structured Asks fields let requesters "fill out what they know" up front.
- **(c) Spec format and approval:** accept/decline/duplicate/snooze are the explicit exit decisions from intake, and teams can require fields (e.g. priority) before an item can leave Triage. This maps to "minimum fields per class before the spec stage".
- **(d) Skills and markdown:** the classification prompt is plain-language **additional guidance** scoped per workspace/team, tuned reactively from observed mistakes. Our intake skill can work the same way: a markdown guidance file per client and team, refined when the classifier is corrected.
