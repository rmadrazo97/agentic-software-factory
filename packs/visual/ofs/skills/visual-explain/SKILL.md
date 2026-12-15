---
name: visual-explain
description: Explains how a feature works as data for an interactive diagram - nested blocks, the arrows between them, a plain-words explanation of each block for a non-engineer, details for engineers and, once the code exists, the exact lines that implement each block. Use it when a change is planned (so people can check the design matches what they want) and again when it is built (so they can check the code matches the design). Output is one JSON document, never HTML or code.
---
# Explain

Describe the feature as a set of boxes a person can open one at a time. The outer box is the whole
feature; inside it are its main parts, in the order work flows through them; inside each part are
its own steps. A reader starts at the top, opens the box they care about, and reads what it does and
why. The diagram is drawn for you by a trusted viewer: you write data only.

The point is verification. A product manager reads the top two levels and checks the design does
what they asked. An engineer opens a box, reads the details and the highlighted code, and checks
the code does what the box says. Write so both can do their check without asking you.

## Shape the tree
- The root is the feature (`kind: "block"`). Give it 3 to 7 children: the main stages, in order.
- Open a stage into its own steps only where a reader would ask "how?". Two or three levels are
  usually enough; never more than five.
- Pick each box's `kind`:
  - `block`: a group of parts (it has children);
  - `step`: one thing that happens;
  - `join`: where paths meet or a check combines results (drawn as a small circle);
  - `io`: what comes in or goes out (a request, a message, a report);
  - `store`: where something is kept (a table, a file, a queue);
  - `external`: a system outside the change (a payment provider, a code host, a person).
- `flow` lists the arrows among a box's direct children, in reading order: `{"from": "a", "to":
  "b"}`, with a short `label` when the arrow means something ("if approved", "on failure"). Both
  ends must be children of that same box. An arrow back to an earlier step (a retry, a loop) is
  allowed and drawn on the side.
- Ids are short lower-case slugs (`check-card`), unique in the whole tree.

## Write each box
- `label`: at most 40 characters, everyday words: "Checks the card", not `validateCardV2()`.
- `explain`: at most 600 characters, for someone who does not write code. Say what the box does,
  why it is there, and what the person using the product notices. No jargon without a short
  meaning in brackets.
- `detail` (optional): at most 1200 characters, for an engineer: the function or module names,
  the data that passes through, the rules and limits, and what happens on failure.
- `refs` (only once the change is built, see below): where the box is implemented.

## Before and after the build
- While the change is planned (triage or specification), there is no code yet: leave `refs` out
  everywhere. Describe the design you intend, so it can be signed off before work starts.
- Once it is built (the change is open for review), add `refs` to the boxes whose code a reviewer
  should read: `{"file": "src/pay/checkout.ts", "start": 40, "end": 72}`. Each file must be one
  of the files the change touches, the path relative to the repository root, and the lines must be
  the lines you read in that file at the change's latest commit. At most 6 refs per box, 60 in all,
  200 lines per ref. Point at the lines that do the work, not a whole file.
- You never copy code into the document: the viewer shows the referenced lines, read from the
  repository by the system that renders it.

## Output contract
- One JSON object, `explain.json`. When your output has an `explain` field, put the object
  there. Otherwise write the file `explain.json`, or a fenced `json` block when you answer in text.
- `{"version": 1, "title": "...", "summary": "...", "root": {node}}` where a node is
  `{"id", "label", "kind", "explain", "detail"?, "refs"?, "children"?, "flow"?}`.
- Limits: title 80 characters, summary 300, label 40, explain 600, detail 1200, flow label 40; at
  most 80 boxes and 5 levels; the whole document at most 64 KB.
- Plain text only. These are refused, and the whole explainer is dropped:
  - any field not listed above;
  - HTML of any kind (`<b>`, `<br>`) and HTML entities such as `&amp;`;
  - Markdown links (`[text](...)`), any URL (`https://...`, `www.`) or `javascript:`;
  - mentions of people or teams (`@name`);
  - control, invisible or direction-changing characters, and line breaks in a label or title;
  - a duplicate id, an arrow whose ends are not both children of the box that holds it, an arrow
    from a box to itself, or the same arrow twice;
  - refs before the change is built, refs to a file the change does not touch, and line ranges
    that end before they start or span more than 200 lines.
- No secrets, keys, personal data, internal hostnames or real customer names.

## Example
```json
{
  "version": 1,
  "title": "Pay an invoice from the invoice page",
  "summary": "A customer opens an unpaid invoice, pays it by card and gets a receipt; a declined card can be retried.",
  "root": {
    "id": "pay-invoice",
    "label": "Pay an invoice",
    "kind": "block",
    "explain": "Lets a customer pay an open invoice without leaving the page. Today they have to email us; this saves a day on average.",
    "children": [
      { "id": "open-invoice", "label": "Opens the invoice", "kind": "io", "explain": "The customer opens an invoice that is not paid yet and sees a Pay now button." },
      {
        "id": "take-payment",
        "label": "Takes the payment",
        "kind": "block",
        "explain": "Checks the card and charges it once, even if the customer presses Pay twice.",
        "detail": "The charge carries an idempotency key made from the invoice id, so a double submit charges once. Declines come back as a reason code shown in plain words.",
        "children": [
          { "id": "check-card", "label": "Checks the card", "kind": "step", "explain": "Asks the card provider whether the card can be charged." },
          { "id": "provider", "label": "Card provider", "kind": "external", "explain": "The outside service that approves or declines the card." },
          { "id": "charge", "label": "Charges once", "kind": "step", "explain": "Takes the money and records the payment, only once per invoice." }
        ],
        "flow": [
          { "from": "check-card", "to": "provider" },
          { "from": "provider", "to": "charge", "label": "approved" },
          { "from": "provider", "to": "check-card", "label": "declined: try again" }
        ]
      },
      { "id": "payments", "label": "Payments table", "kind": "store", "explain": "Keeps one row per paid invoice, so the invoice shows as paid everywhere." },
      { "id": "receipt", "label": "Shows the receipt", "kind": "io", "explain": "The customer sees a receipt and gets the same by email." }
    ],
    "flow": [
      { "from": "open-invoice", "to": "take-payment" },
      { "from": "take-payment", "to": "payments" },
      { "from": "payments", "to": "receipt" }
    ]
  }
}
```
