---
name: visual-flow
description: Draws what a change does as one small Mermaid flowchart or sequence diagram, with plain labels a non-engineer can read. Use it when a feature or fix is described, planned or reviewed, so people see the path through the product before reading prose. Output is diagram text only.
---
# Flow

Draw the change as one diagram a product manager, a designer and an engineer can all read in ten
seconds. Show what happens for the person using the product, step by step, and where the change
sits in that path. The diagram is a picture of the intent, not of the code.

## Choose the diagram
- `flowchart LR` (or `TD`) for a path through screens, decisions and outcomes: "the user taps Pay,
  the card is checked, the receipt is shown".
- `sequenceDiagram` when the point is who talks to whom and in what order: the person, the app,
  and each outside service.
- One diagram only. If the change has two unrelated parts, draw the one people will ask about.

## Write it
- At most 25 nodes (or participants plus messages in a sequence diagram). Fewer is better.
- Plain labels in everyday words: "Checks the card", not `validateCardTokenV2()`. Put each label in
  double quotes: `A["Checks the card"]`.
- Mark what is new or changed with a class, for example `classDef new stroke-width:3px` and
  `B["Shows the receipt"]:::new`, and say what the highlight means in a node or the title.
- Name decisions as questions: `C{"Card accepted?"}` with `-- yes -->` and `-- no -->` edges.
- No secrets, keys, personal data, internal hostnames or real customer names.

## Output contract
- Kind `mermaid`, name `flow`. When your output has a `visuals` list, add
  `{"kind": "mermaid", "name": "flow", "body": "<the diagram>"}` to it. Otherwise write the file
  `flow.mmd`, or a fenced `mermaid` block when you answer in text.
- The body is the diagram text only: it starts with `flowchart` or `sequenceDiagram`, with no fence
  around it, at most 200 lines and 16 KB.
- Plain diagram text, nothing else. These are refused, and the whole diagram is dropped:
  - HTML of any kind, including `<br>` in labels, and HTML entities such as `&amp;`;
  - `click`, `call` or `callback` lines, and `link` or `links` lines;
  - any URL (`https://...`), `url(...)` or `javascript:`;
  - `%%{init: ...}%%` directives and `---` frontmatter;
  - a code fence inside the body.

## Example
```mermaid
flowchart LR
  A["Opens the invoice"] --> B{"Paid already?"}
  B -- yes --> C["Shows the receipt"]
  B -- no --> D["Shows Pay now"]:::new
  D --> E["Card checked"] --> C
  classDef new stroke-width:3px
```
