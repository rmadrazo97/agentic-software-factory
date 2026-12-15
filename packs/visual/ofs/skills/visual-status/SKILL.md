---
name: visual-status
description: Draws the journey of one piece of work - a ticket, request or feature - through its statuses as a Mermaid user-journey diagram, from asked to shipped, with how each step went. Use it when work is planned or moves to a new status, so anyone can see where it is and what is left.
---
# Status

Draw where one piece of work is on its way from "asked" to "shipped", as a Mermaid `journey`. It
answers "where is it, what happened, what is next" for someone who was not in the room.

## The journey
- One `section` per phase, in order. Use the phases the work really goes through; a usual set is:
  Asked, Planned, Building, In review, Shipped. Leave out phases that do not apply.
- Inside each section, one task per status or step, in past tense when done and future tense
  when not yet: "Brief written", "Checks pass", "Will merge after review".
- Each task has a score from 1 to 5 for how it went (5 smooth, 3 waiting, 1 blocked or failed)
  and who did it: `Team`, `Reviewer`, `Requester`, or the role that acted. Plain role names only,
  never a person's real name.
- Mark the current status by its words: "Now in review" (no colon inside a task name).
- At most 12 tasks. Title the diagram with the work's short title.

## Output contract
- Kind `mermaid`, name `status`. When your output has a `visuals` list, add
  `{"kind": "mermaid", "name": "status", "body": "<the diagram>"}` to it. Otherwise write the file
  `status.mmd`, or a fenced `mermaid` block when you answer in text.
- The body starts with `journey` and has no fence around it: at most 200 lines and 16 KB.
- Plain diagram text only. Refused, and the whole diagram dropped: HTML or HTML entities, any URL,
  `url(...)`, `javascript:`, `click` or `link` lines, `%%{init: ...}%%` directives, `---`
  frontmatter, or a code fence inside the body.

## Example
```mermaid
journey
  title Pay now on invoices
  section Asked
    Request filed: 5: Requester
    Brief written: 5: Team
  section Building
    Code and tests: 4: Team
    Checks pass: 3: Team
  section In review
    Now in review: 3: Reviewer
  section Shipped
    Will merge after review: 3: Team
```
