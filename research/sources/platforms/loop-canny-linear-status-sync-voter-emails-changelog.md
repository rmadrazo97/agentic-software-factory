# Canny help center: "Linear integration", "Status change emails" and "Changelog" (status sync from the tracker notifies voters; changelog entries link to the requests they answer)

> **Source record**
> - **ID:** S-329
> - **Author / org:** Canny (customer feedback platform), help center
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://help.canny.io/en/articles/6300217-linear-integration ; https://help.canny.io/en/articles/1291127-status-change-emails ; https://help.canny.io/articles/3006399-changelog
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the three article texts were read; screenshots (incl. the status-mapping example and the email layout) were not inspected; the "Changelog emails" and "Changelog audiences" articles were not read.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
Canny collects feature requests as ideas (posts) with votes. An idea links to one Linear issue or project, and the admin maps Linear statuses to Canny statuses; on the current "Ideas" version the sync is two-way. When an idea's status changes, including changes triggered by Jira, ClickUp or Linear, Canny emails the voters (and optionally users whose feedback was captured internally) with the update message the admin wrote. Separately, a changelog entry can link the ideas it answers, and people opening a linked idea are sent to the entry. Together this is a feedback-board version of closing the loop: the tracker status drives the customer notification.

## Detailed notes

### Linear integration
- Available on Pro and Business plans; installed by the workspace owner and authorized against the Linear workspace.
- Link from an idea's "Linked issues" sidebar: search an existing Linear issue or project, or create a new issue. Legacy version: link from the post sidebar or push from the admin roadmap.
- Rules: one Linear issue or project per idea; merging ideas drops the merged idea's links; one-to-many links from migrated data skip status sync.
- Status sync: two-way for Ideas, one-way (Linear → Canny) for the legacy version. The admin maps statuses on the Linear settings page; issue and project statuses share one mapping.

### Status change emails
- Sent to end-users associated with the idea: a "Notify voters" option in the status change flow, plus an option to notify users "tracked internally" (people whose feedback was captured as insights without voting).
- Admins listed in settings also get them (except the admin who made the change).
- Status changes from development integrations (Jira, ClickUp, Linear named) follow the same process.
- Content: board branding, the update message written with the status change, and any attached images. Replies to the email are not recorded; users must use the reply button.
- Private boards: only users with access are notified. Unsubscribe removes the user from all instant notifications.

### Changelog
- An entry can "Link any posts that are related to this entry"; users opening a linked post are directed to the entry.
- Paid plans: end-users can subscribe to emails for new entries; entries can be limited to user segments.
- The page does not say whether linking a post to an entry changes the post's status or notifies its voters.

## Key quotes
1. Changelog: "Link any posts that are related to this entry."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005: the customer can be told when it shipped | A tracker status change (Linear) propagates to the feedback item and emails its voters automatically, with an admin-written message | ✅ supports (automated loop for feedback-board requesters) |

## Relevance to our framework
- **(a) Signals entering as requests:** a public or internal feedback board is one structured entry channel; "insights" let internal staff attach feedback from calls or tickets to an idea without the customer voting.
- **(b) Dedupe and evidence:** votes and attached insights on one idea are the dedupe and evidence model: one canonical request, many requesters, each with their source.
- **(c) Tracing and closing the loop:** adopt **"status mapping drives notification"**: the factory only moves the tracker status (e.g. to Released after deploy, per S-327), and the feedback tool notifies every linked requester. Key design choice for us: map the *released* status, not *merged* or *done*, to the customer-visible "Complete". The changelog entry that links the requests it answers is the light public record of "what shipped for whom".
