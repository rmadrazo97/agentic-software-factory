# Linear docs: "Customer Requests", "Intercom" (incl. "Create with Linear Agent"), "Gong" (recording intake) + the "Intake" product page

> **Source record**
> - **ID:** S-313
> - **Author / org:** Linear (product documentation and product page)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://linear.app/docs/customer-requests ; https://linear.app/docs/intercom ; https://linear.app/docs/gong ; https://linear.app/intake (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the three docs pages and the Intake page read (screenshots and embedded videos not inspected; the Zendesk and Front docs pages were downloaded but only skimmed; the "Managing Customers" API guide was not read)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-173 (Linear Triage, Triage Intelligence, Asks: the intake inbox and duplicate detection) and S-082/S-089 (delegating issues to agents). This record covers how **customer signals** (support conversations, sales calls, Slack) become issues with the original evidence attached and a per-customer tally.

## Summary
Linear's **Customer Requests** feature attaches a "request" object to an issue or project every time a customer signal is linked to it. Each request quotes the original message, links back to the source (an Intercom conversation, a Zendesk ticket, a Slack message, a Gong timestamp), names the person and timestamp, and maps the requester to a **Customer** (an organization identified by email domain, with tier, revenue, size and status synced from the support tool). This gives three things at once: evidence on the issue, a customer page listing everything one account asked for, and views ranked by number or value of requesting customers. On top of this, the **Linear Agent** can draft issues from a whole Intercom/Zendesk conversation, and (Enterprise) reads **Gong call recordings** on its own, filters out non-actionable talk, and files issues into Triage with speaker-attributed transcript excerpts and a link to the exact moment in the recording. When an issue completes, the support conversation is reopened with an internal note, which starts the "tell the customer" step.

## Detailed notes

### Customer Requests (the data model)
- Purpose: bring the voice of the customer into product development. Customer-facing teams can see every request one account made; product teams can filter issues and projects by customer name, count, status, tier, revenue and size.
- **Customer** = an organization with a unique domain, name, logo and attributes. Created automatically by integrations when the first request arrives, mapped by the requester's **email domain**. Duplicate customers are prevented in most cases and can be merged.
- **Customer request** = a link between a piece of user feedback and an issue or project. Created automatically when an issue is created or linked from Intercom, Zendesk, Front, Salesforce, Asks or the Slack integration; can also be added by hand (e.g. during an in-person meeting) or via the GraphQL API (`customerNeedCreate`, `customerCreate`). Third-party tools (Plain, Pylon) can create requests too, and developers can add request support to their own integrations through the API.
- Requests made by an integration **quote the original message**, can be edited to add images, video or context, and include a **link to the source**, the user's name and a timestamp.
- **Mark as important:** a binary per-request flag so a critical need from one customer stands out from nice-to-haves from others.
- **Synced attributes:** owner, revenue, size, status and tier can be mapped from Intercom, Zendesk or Front (Intercom syncs in real time, others every 12 hours).
- **Views:** e.g. issues with requests from Enterprise-tier customers with at least 20 requests, ordered by customer count, to consult when planning cycles. Subscribing to a view can alert when, say, an issue is raised by customers who later churned.
- **Notifications:** subscribers get inbox notifications when new requests are added; a customer page can notify when a request is added, marked important, completed or cancelled.
- Default team: admins choose a team that receives issues created from requests (Linear recommends a team used only for feedback).
- **Privacy and hygiene controls:** admins can exclude domains and emails so they never create customers (Linear excludes its own domain); common consumer mail providers (Gmail, Outlook and a listed set of others) are excluded automatically. Guests see nothing related to Customer Requests; Slack users without a Linear account never see the customer list, but their Asks are still matched to a customer by domain. Each support integration can be stopped from creating customers or requests.
- Export: requests for a customer, issue or project can be exported as CSV.

### Intercom integration
- Create or link Linear issues from the Intercom conversation sidebar; linked issues show their identifier, status and assignee in Intercom; the conversation appears as a link attachment on the Linear issue. Many conversations can link to one issue and vice versa (this is how duplicates of the same report accumulate on one issue).
- Issues created without an explicit status land in **Triage** when the team uses it.
- **Create with Linear Agent:** the agent analyzes the whole conversation (customer messages, support replies, metadata, attachments), identifies the underlying product request or bug and drafts the title and description. Users can add per-use instructions; admins can set persistent guidance (routing hints, examples, references) to pick the right team or template.
- Linking a conversation creates a customer request from the contact and company data.
- Admins can designate up to 10 issue templates for use from Intercom.
- **Closing the loop:** when a linked issue is completed or canceled, Linear posts an internal note to the Intercom conversation and **reopens it by default** (configurable separately for completed, canceled and new comments). Intercom posts internal notes on create, cancel and complete, optionally on every status change. Internal notes in Intercom do not sync back.

### Gong integration (Enterprise; needs Linear Agent)
- Linear periodically checks for new Gong recordings and analyzes only **customer-facing** calls; internal or private calls and recordings under 10 minutes are skipped.
- It filters out non-actionable items (sales questions, beta-access requests, general inquiries, internal commentary).
- Each resulting issue holds a concise summary, the customer's motivation, **transcript excerpts with speaker attribution**, and a link to the **timestamp** in the recording. One call can yield several issues. Issues go to the team's Triage view for review.
- Admins can give routing guidance (examples, team mentions, internal rules) and optionally mention call participants in the issue. Customers are created just in time or reused.
- No Linear seats are needed for Gong users; once configured it runs on all external calls.

### Intake product page (marketing)
- Positions intake as "self-driving": Slack/Teams mentions of @Linear create issues from thread context and can delegate them to a coding agent in the same command (examples name Cursor, Copilot and Codex); Intercom/Zendesk conversations become well-scoped issues, including from long threads that cover several topics; Gong transcripts become issues without anyone prompting or clicking.
- Triage Intelligence suggests assignees, teams, projects and labels and finds duplicates (covered in S-173); triage rules, a rotating triage owner and SLAs follow.

## Key quotes
- "When made from an integration, the customer request will quote the original message from the user." (Customer Requests › From integrations)
- "Each issue includes a drafted title and description, speaker-attributed excerpts pulled directly from the transcript, and a link to the exact moment in the recording where the request or problem was raised." (Gong › Overview)
- "The system filters out items that aren’t actionable, like sales-related questions, beta access requests, general inquiries, or internal commentary." (Gong › How it works)
- "When a linked issue is completed or canceled, Linear posts an internal note to the Intercom conversation and reopens it by default." (Intercom › Re-open conversations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005 / S-057: every customer call has a recording and is one of the "two truths"; the factory should let customer signals enter as requests | Linear's Gong intake treats the recording as the evidence: issues carry transcript excerpts and a deep link to the moment in the call | ✅ confirmed (a shipping product does exactly this) |
| S-173: marking an issue as duplicate merges attachments and customer requests into the canonical issue | Consistent: many conversations can link to one issue, and each linked conversation becomes a request on it | ✅ confirmed |

## Relevance to our framework
- **(a) Signals entering as requests:** adopt Linear's split between **"evidence object" and "work item"**. A customer signal does not become a new ticket by default; it becomes a *request* (quote + source link + who + when + customer) attached to an existing or new issue in the intake inbox (F-008 triage). Agent drafting (Intercom "Create with Linear Agent", Gong intake) writes the issue text, but everything lands in **Triage** for a human or the triage skill to accept. Gong's filters (customer-facing only, minimum length, drop sales/beta/internal talk) are a good default rule set for call intake.
- **(b) Dedupe and evidence:** dedupe by *linking* more requests to the same issue, not by deleting signals; the count of distinct customers (weighted by tier, "important" flag) becomes the priority signal. Always keep the **original quote and a link** (for calls, a timestamp link) so nobody has to re-interpret the request. PII hygiene comes from structure: customers are organizations keyed by domain, consumer mail domains are excluded, guests and non-members never see customer lists, and the transcript stays in Gong (only excerpts move).
- **(c) Trace and close the loop:** the request object is the hook for closing the loop: issue completion reopens the support conversation with an internal note, so a human tells the customer. Pair with S-322 (Linear Releases, recorded by a parallel group) so the trigger is "available to customers", not "PR merged".
- Lightest adoption: if the client already uses Linear, turn on Customer Requests plus the support-tool integration and require a request (quote + link) on any issue that came from a customer; the factory reads requests via the API instead of building its own feedback store.
