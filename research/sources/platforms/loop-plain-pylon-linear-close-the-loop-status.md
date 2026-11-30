# Plain and Pylon: linking support threads to Linear issues, and the "Close the Loop" / "Waiting On You" status when the linked issue is done

> **Source record**
> - **ID:** S-328
> - **Author / org:** Plain (support platform) and Pylon (B2B support platform), product documentation
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://www.plain.com/docs/product/integrations/linear.md ; https://docs.usepylon.com/product-ticketing/linear.md (redirects to the Pylon docs "Integrations → Ticketing → Linear" page)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both Linear integration pages read in full (screenshots not inspected). Plain's workflows-library page "Suggest a reply when linked work is done" returned 404 and was not read; the Pylon article on Linear Customer Requests was not read.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
Two modern support tools implement the same closing-the-loop pattern on top of Linear. A support agent links a customer thread to a Linear issue (new or existing). When that Linear issue is completed or canceled, the support thread automatically changes status (Plain: **Close the Loop**; Pylon: **Waiting On You**) so a human tells the customer. Neither documented integration sends the customer a message automatically: the system creates a task for a person, and the person writes the reply. Both can also create Linear **Customer Requests** on link, so the issue carries the customer evidence. Plain lets automation link threads to issues through its API.

## Detailed notes

### Plain
- Purpose: "track feature requests and bugs reported by customers"; link a Linear issue to any thread and get prompted to follow up when the issue is completed or canceled.
- Linking: from the thread sidebar ("Thread links") or a keyboard shortcut; create a new Linear issue or link an existing one; Linear issue templates can be chosen.
- Status: when the linked issue is completed or canceled, the thread moves automatically to **Close the Loop**.
- API: the `createThreadLink` mutation links a Linear issue to a thread, including from a machine-user API key (needs `threadLink:create` and `threadLink:read`), described as useful "for automation workflows that open Linear issues".
- Customer Requests: if the Linear workspace supports them, Plain creates a Customer and a Customer Request in Linear when linking.
- Failure mode: if the Plain app in Linear is scoped to some teams, status changes for other teams' issues are "silently skipped"; the fix is to allow all teams.

### Pylon
- Create a Linear issue from the Pylon issue sidebar or from a Slack triage channel button, with an AI-generated title prefilled; or link an existing issue by search, identifier or URL.
- Linking an open Linear issue can change the Pylon issue's status (configurable, or via triggers on "Product ticket linked to issue").
- Comment sync: Linear comments arrive as internal notes in Pylon; Pylon comments on the internal thread sync back to Linear. Optional: exclude comments from Linear app accounts, "including AI agents".
- On completion: the Pylon issue gets a notification and, by default, moves to **Waiting On You** "so you can tell the customer about the completed change"; this can be turned off or replaced by triggers.
- Pylon embeds a module in the Linear issue so engineers see the customer context; it can also create Linear Customer Requests.

## Key quotes
1. Plain: "When the Linear issue is completed or canceled, the thread automatically moves to **Close the Loop**."
2. Pylon: "By default, it also moves to **Waiting On You** so you can tell the customer about the completed change."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005: the customer can be told when it shipped (closing the loop) | Both tools turn "linked issue done" into a human task on the original support thread; they do not message the customer automatically | ⚠️ supports the loop, but the documented practice keeps a human in the customer-facing step |

## Relevance to our framework
- **(a) Signals entering as requests:** the support thread is the entry point; one click (or Plain's API) creates or links the tracker issue, with the customer and the thread attached. A factory intake agent could call the same link API instead of a human retyping the request.
- **(b) Dedupe and evidence:** linking many threads to one existing issue is the dedupe step; Customer Requests on the Linear issue carry the evidence (who asked, which thread).
- **(c) Tracing and closing the loop:** adopt the **"done → back to the original thread as a task"** pattern: when the factory's request issue closes (or, better, when the release comment from S-327 lands), the linked support thread moves to a "close the loop" state and a drafted reply is prepared; a human (or, at a low risk tier, an approved template) sends it. Note the trigger in both tools is issue *completion*, not *deploy*; the factory should fire on "released to the customer's environment" to avoid telling customers too early.
