# Review B of 03-operating-model (draft v0): thinness and readability

**Verdict:** the content is sound; the document is too long. It runs about 5,100 words, and roughly 3,300 of them (§4 to §8) restate the designs. The one-minute test passes only if the reader stops after §1. Target: about 1,500 words.

## Keep

- **Summary** (lines 7–15) and the **§1 stage table**. Together they are the line.
- **§3 lanes**: the only place the three lanes sit side by side.
- **Open points**: the only new information in the document.
- "Notes that hold across stages" (lines 145–148). Move them up, under the §1 table.

## Cut, and replace with a pointer

- **§4 Service invariants table** (lines 208–222): a pure restatement, and each row already cites its source. Replace with one line: "Invariants live in each design; a run never approves or merges, and missing data fails closed."
- **§4 Fixed checks** (16 rows): §2 already states each gate per stage. Keep only the fail-closed rule from the Summary ("it never passes by default").
- **§5 Artefacts catalogue** (21 rows): the retention figures belong to telemetry and decisions 27–28. Keep the closing sentence (line 250) and a link.
- **§6 Cadences** (16 rows): a copy of numbers that will drift. Keep digest, heartbeat and the value note; link the rest.
- **§7 Capacity table**: the Solo, Startup and SMB dollar and turn defaults belong to [cost]. Keep the first sentence (line 275) and "What stops the line", cut to four bullets.
- **§8 Exceptions**: every row carries a "Design" cell, so each is already a pointer. Keep run-hits-limit, rollback and Solo client. Move **PoC personal mode** to [model-access], where decision 47 lives, and leave one line here.
- **Status line** (line 3): seven clauses. Keep status, date and "adds no mechanism"; move the citation convention to a footnote.

## Restructure

1. **Twelve stages to eight, matching the eight lifecycle states.** The §1 table already shows the mismatch: stages 2 and 3 are both "2 Triaged", and 7 to 9 share state 6. Merge Triage with Spec ("Shape"), Plan with Build ("Run"), and Review with Merge tier ("Review and merge": §2.8 has no gate of its own beyond the tier). Present Observe and Learn as "around the line", not as stages: Observe's entry is "any state change".
2. **§2 as one table or four-line blocks.** Drop the "Entry" bullets (each repeats the previous stage's artefact) and the "Design" bullets (link the stage name).
3. **Tables for a phone.** §1 has five columns: drop "Lifecycle state". §3 has three long-prose columns and nine rows: turn it into three short lists, or keep only the rows that differ (triggers, stages 1–4, questions, budget). Any four-column table that survives becomes a list.
4. **One home for accept.** It is described in the Summary, §2.4, the §4 human table and §3. Keep the Summary and §2.4.

## Jargon and ID noise

- Bare invariant citations ("signals 2", "identity 6", "runtime 4", "agents 2") appear about 40 times and mean nothing without the designs open. Use them only when stating a rule; never stack them (line 82 has six in one sentence).
- Event names add nothing for this reader: `gate.refused`, `raise.cap_hit`, `publish.refused`, `isolation.unavailable`, `merge.decision`, `patch.stale`.
- Field paths: `Policy.apps.<name>.triggers`, `areas[].maxTier`, `mergeTiers.*.require`, `dedupeKey`. Say "the app's allowed triggers".
- Define once or drop: "ratchet", "reaper", "ring 0", "route `seat`", "merge base", "microVM".
- Line 19, "this document is their text", then fits one page.

## One check

The `[F-00x]` links point to `../research/findings/`; confirm the path against `docs/00-research/`.
