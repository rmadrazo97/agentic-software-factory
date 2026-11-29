# Devin docs: "When to Use Devin", "Ask Devin", "Linear" (skill labels) and "Auto-triage"

> **Source record**
> - **ID:** S-171
> - **Author / org:** Cognition (Devin product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://docs.devin.ai/essential-guidelines/when-to-use-devin ; https://docs.devin.ai/work-with-devin/ask-devin ; https://docs.devin.ai/integrations/linear ; https://docs.devin.ai/product-guides/auto-triage (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the four pages read (images and videos not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-039 (Devin platform overview), S-013 (Cognition, Slack-first), S-143 and S-162 (Devin Review, testing). This record covers task sizing, the planning surface and ticket/chat intake.

## Summary
Devin's docs give a practical intake recipe. **Sizing:** a task suits a single session if it has clear success criteria and enough context; "if a task would take you three hours or less, Devin can most likely do it", and larger work should be split; sessions should stay XS, S or M as measured by Session Insights. **Planning:** for complex tasks, scope the work first in **Ask Devin**, a read-only codebase Q&A and planning surface that **generates a context-rich prompt** to start the implementation session. **Ticket intake:** in Linear, the ticket's label picks the skill (`@skills:<name>`, legacy `!plan` / `!implement`), assignment uses a default skill, and automation triggers fire on team, label or status transitions. **Chat intake:** the legacy Auto-triage automation (now superseded by Devin Oncall) has a persistent Devin watch a Slack channel, filter noise, deduplicate, spawn sub-sessions per actionable bug and route to code owners, with a setup prompt such as "Ask for more details if the report is vague."

## Detailed notes

### When to Use Devin
- TLDR: Devin handles most tasks, including medium and hard ones; clearer instructions raise success, "especially for complex tasks".
- Best practice: "Scope tasks with Ask Devin before implementation": explore the codebase, scope the approach, let Devin auto-generate a high-context prompt "before a single line of code is written". Also: tag Devin in Slack/Teams from conversations about bugs or feature requests; run parallel Devins on independent tasks.
- **Evaluating tasks:** (1) Can I describe clear success criteria (tests, CI, verifiable outcomes)? (2) Is there enough context (files, patterns, docs, examples)? (3) Would breaking it down help (split very large projects into focused sessions)?
- Rule of thumb: three hours or less of your own time → Devin can most likely do it; longer → break into smaller sessions.
- Pre-task checklist: task definition and scope (clear start and end, explicit success criteria; for complex tasks use Ask Devin to scope collaboratively); available context (examples, prototypes, links, design files, MCP connections); success validation (test suites, lint, compile; Devin can test in the browser; Devin Review); review effort; task size ("keep sessions focused (XS, S, or M as measured by Session Insights)").
- Post-task: repeated session-usage limits suggest the task was too complex; Session Insights suggests an improved prompt for similar future tasks.

### Ask Devin
- Two uses: ask questions about the code (cited answers from indexed repos) and **plan tasks**: "scope and plan implementation before writing code. Devin generates a context-rich prompt based on what it learns, ready to hand off to an Agent session."
- Recommended workflow: index the repo → explore and plan in Ask Devin (it has a "Plan mode" for scoping) → start the session from the conversation, so it starts with clear context and an auto-tailored prompt; session status shows inside the Ask Devin conversation.

### Linear integration
- Three triggers: assign the ticket to Devin (uses the **default skill**), add a **skill label** (session runs that skill), or @mention Devin in a comment (the comment becomes the instruction, no skill).
- Skill labels: `@skills:<skill name>` or `@skills:<plugin>:<skill name>`, synced into a "Devin Skills" label group; older `!` labels such as `!plan` and `!implement` still work.
- Automation triggers filter on teams, labels and statuses, optionally naming a skill; they use edge detection (fire only on the transition into matching).
- During the session Devin posts activity, syncs its todo list to Linear's plan UI, accepts follow-ups, and links the PR.

### Auto-triage (legacy; superseded by Devin Oncall)
- A persistent parent Devin watches a Slack channel 24/7, "decides what needs attention", filters noise, detects duplicates, and spawns child sessions that read the code, trace the root cause, post a diagnosis in-thread and tag the code owner.
- Customised by a **setup prompt** injected into instructions, e.g. focus areas and team routing, "Only investigate issues that include error logs or stack traces. Ask for more details if the report is vague."
- A shared **scratchpad** is long-term memory: recently triaged items, a routing table of code areas to owners, duplicates, context across restarts. Routing corrections in the thread update the table.
- Tips: start with a focused bug channel; set what to prioritise and ignore; connect observability MCPs; consider a network policy because Slack messages are untrusted input.

## Key quotes
1. "As a rule of thumb: if a task would take you three hours or less, Devin can most likely do it." (When to Use Devin, Evaluating Tasks)
2. "Devin generates a context-rich prompt based on what it learns, ready to hand off to an Agent session." (Ask Devin, Overview)
3. "Older `!` labels created before skill labels existed (e.g. `!plan`, `!implement`) keep working." (Linear, Add a skill label)
4. "Only investigate issues that include error logs or stack traces. Ask for more details if the report is vague." (Auto-triage, setup prompt example)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1) mentions Devin's "planning/'ask mode'" | Ask Devin is the planning surface (with a Plan mode) that outputs the session prompt | ✅ confirmed |
| F-001 plane 1 cites S-013 (Cognition, Slack-first intake) | Docs confirm Slack/Teams tagging and a Slack-channel triage automation (legacy, now Devin Oncall) | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** a three-question gate (success criteria? enough context? should it be split?) plus a time-based size rule (≤3 human-hours = one session) and post-hoc size buckets (XS/S/M). For chat intake, a triage agent first decides "actionable or noise, new or duplicate, which owner" before any build starts.
- **(b) How much to ask:** ask only when the report is vague; a triage prompt can make "needs logs or stack trace" a precondition. For complex work, run a read-only scoping conversation first and let it *write the implementation prompt*.
- **(c) Spec format and approval:** the hand-off artefact is a generated, context-rich prompt rather than a formal spec; for larger work the session's todo list is mirrored into the tracker's plan UI where the human can follow it.
- **(d) Skills and markdown:** **the ticket label selects the skill** (`!plan` vs `!implement`, `@skills:<name>`), and a default skill covers unlabelled tickets. This is a clean way to make "classification → process" a routing table from tracker labels to markdown skills. The triage routing table lives in a scratchpad file the agent maintains.
