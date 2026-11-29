# How to turn a Zendesk or Intercom ticket into a Cursor agent task (+ "Is It Safe to Give Your Coding Agent Access to Customer Support Data?")

> **Source record**
> - **ID:** S-314
> - **Author / org:** Talton Figgins, Modem (vendor of a feedback-clustering tool; both guides end with a pitch for Modem, which the author discloses)
> - **Type:** article (two vendor guides) (folder: `articles/`)
> - **Date:** published 2026-09-08, updated 2026-10-05 (ticket-to-Cursor guide); published 2026-09-05 (safety guide)
> - **URL:** https://modem.dev/guides/how-to-turn-a-zendesk-or-intercom-ticket-into-a-cursor-agent-task ; https://modem.dev/guides/is-it-safe-to-give-your-coding-agent-access-to-customer-support-data
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of both guides read (inline diagrams read only as their text labels; the Cursor, Zendesk and Intercom docs they cite were not opened)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
Two practitioner-style guides on the gap between support tickets and coding agents. The first says that, as of its writing, no support tool hands a ticket to a coding agent in one step (Cursor's documented triggers are Slack, Linear, GitHub/Bitbucket comments, its apps and API), so teams glue it together: turn the ticket into a prompt that is actually a task (repro, a pointer into the code, account context), start the agent by chat, CLI or a webhook that calls the agent API with auto-PR, and review the PR. The DIY pipeline breaks first on **dedupe across channels** and **account context**, which is the vendor's pitch. The second guide argues the real risk of connecting agents to support data is **credential scope**, not model output: Zendesk and Intercom grant access per role or workspace, never per ticket, so an agent token reads every ticket its role can see, including names, emails, internal notes, attachments and secrets customers pasted. Its guardrails: a dedicated read-only integration user, no write scopes by default, and stripping the ticket before it reaches the prompt.

## Detailed notes

### Guide 1: ticket → Cursor agent task
- A Cursor cloud agent task is essentially an API call with a required prompt and optional repo/branch, model, name and an auto-create-PR flag; the CLI offers the same non-interactively. Either way the agent only sees what is in the prompt.
- **Step 1, ticket to task:** a raw ticket ("route recalculation is stuck") is not a task. Add (1) the repro stated plainly (action, expected, actual), (2) a pointer into the codebase, even a guess, to save a search pass, (3) the account context (plan tier, prior related tickets, whether this is the first or fifth report). Nothing copies this for you in either tool.
- **Step 2, trigger, in order of adoption:** paste into Cursor chat (fine below a couple of tickets a week) → CLI command (repeatable for a rotation) → webhook from Zendesk/Intercom on ticket creation to a small handler that assembles the prompt and calls the agent API with auto-PR, "no person in the loop for well-understood ticket shapes".
- **Where DIY runs out:** a webhook handler sees one system only (Intercom or Zendesk, not both); account context must be fetched separately each time; and **nothing dedupes across channels**, so the same root cause gets reported, and sometimes fixed, more than once from different starting points.
- Vendor section: Modem clusters tickets, Slack messages and sales calls into one topic per underlying issue with every report and requester attached, then composes the agent brief from the topic (bug reports, customer quotes, account history) and delegates to a Cursor cloud agent on request.
- Closing advice: write the three-line prompt template (repro, file guess, the one line of account context that changes urgency) and try it by hand on the next few tickets before building any webhook.

### Guide 2: is it safe?
- Exposure: a ticket carries the requester's name, email, company, plan, full history including internal notes, attachments, and the requester's other tickets; an agent asked to "check the ticket" may pull all of it into context.
- Neither Zendesk nor Intercom offers "just this ticket": Zendesk limits by agent role (the API returns all tickets the role can see; per the guide, Zendesk's API reference says so); Intercom by workspace and feature permissions. A restricted integration role still reads every ticket in its groups.
- Treat the credential as an **unmanaged service account**, not a chat feature (quotes a Show HN post: the risk is what the agent does, not what the model says).
- Realistic failures are procedural: credentials that outlive the project, tokens in a shared `.env` that lands in a repo, or an agent that quotes a customer's email back **in a commit message** or a public Slack thread.
- **Three guardrails:** a dedicated, read-only integration user scoped to needed groups, named for its purpose and rotated; **never wire write scopes by default** (replying to customers or closing tickets is a separate, reviewed decision); **strip the ticket before the prompt** at low volume (copy the two or three lines that describe the bug, leave out email and company unless relevant).
- Upkeep matters: someone must keep the role scoped over time and notice when a teammate widens it. Vendor section: Modem connects via OAuth with scope chosen at setup and exposes an MCP server that answers "has this been reported before" without giving the agent account-wide access.

## Key quotes
- "A raw ticket isn't a task." (Guide 1, Step 1)
- "And nothing dedupes across channels." (Guide 1, Where the DIY pipeline runs out)
- "Neither platform has a setting that hands out access to a single conversation." (Guide 2, intro)
- "Strip the ticket before it hits the prompt, when volume is low." (Guide 2, Three guardrails)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-057 (Coram): almost nobody has direct access to customer data | Consistent: the guide's main risk is an agent credential that can read all customer tickets | ✅ consistent (applies the same rule to agents) |

## Relevance to our framework
Vendor-authored, so weigh the "build vs. buy" framing accordingly; the mechanics and guardrails are generic.
- **(a) Signals entering as requests:** an agent should never receive a raw ticket. The intake step (F-008) turns it into a **task brief** with repro, code pointer and one line of account context, plus a link back to the ticket. Start manual (paste/CLI), automate only when volume makes copying the bottleneck, and only for well-understood ticket shapes.
- **(b) Dedupe and evidence:** dedupe must happen **before** the agent starts, across all channels, or the factory fixes the same root cause twice. The brief carries selected customer quotes as evidence, not the whole thread.
- **PII:** the factory's coding agents should **not hold support-tool credentials at all**; an intake service with a dedicated, read-only, group-scoped integration user produces a redacted brief, and the coding agent only reads that brief. Explicit rule worth adopting: no customer names, emails or quotes in commits, PR text or public channels.
- **(c) Trace and close the loop:** not covered; write actions back into the support tool (reply, close) are a separate, reviewed capability (matches Plain's approval split, S-315).
