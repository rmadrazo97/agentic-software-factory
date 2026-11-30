# Review B of 03-operating-model (draft v0): thinness and readability

**Verdict:** sound content, too long. About 5,100 words, of which roughly 3,300 (§4 to §8) restate the designs. The one-minute test passes only if the reader stops after §1. Target: about 1,500 words.

## Keep

- **Summary** (lines 7–15) and the **§1 stage table**: together they are the line.
- **§3 lanes**: the only side-by-side view.
- **Open points**: the only new information.
- "Notes that hold across stages" (lines 145–148), moved up under the §1 table.

## Cut to a pointer

- **§4 Service invariants** (lines 208–222): pure restatement; each row already cites its source. Replace with: "Invariants live in each design; a run never approves or merges, and missing data fails closed."
- **§4 Fixed checks** (16 rows): §2 already gives each stage's gate.
- **§5 Artefacts** (21 rows): keep the closing sentence (line 250) and a link. Retention belongs to decisions 27–28.
- **§6 Cadences** (16 rows): copied numbers that will drift. Keep digest, heartbeat and value note.
- **§7 Capacity table**: the Solo, Startup and SMB defaults belong to [cost]. Keep line 275 and "What stops the line".
- **§8 Exceptions**: every row has a "Design" cell, so it is already a pointer. Keep run-hits-limit, rollback and Solo client. Move **PoC personal mode** to [model-access]; leave one line.
- **Status line** (line 3): seven clauses. Keep status, date and "adds no mechanism".

## Restructure

1. **Twelve stages to eight.** The §1 table shows the overlap: stages 2 and 3 are both "2 Triaged"; 7 to 9 share state 6. Merge Triage with Spec, Plan with Build, Review with Merge tier (§2.8 has no gate beyond the tier). Show Observe and Learn as "around the line": Observe's entry is "any state change".
2. **§2 as four-line blocks.** Drop "Entry" (it repeats the previous stage's artefact) and "Design" (link the stage name).
3. **Tables for a phone.** §1: drop the "Lifecycle state" column. §3: nine rows of prose in three columns; keep only rows that differ (triggers, stages 1–4, questions, budget), as three short lists.
4. **One home for accept.** It appears in the Summary, §2.4, §3 and §4. Keep the first two.

## Jargon and ID noise

- Bare citations ("signals 2", "identity 6", "agents 2") appear about 40 times and mean nothing without the designs open. Line 82 stacks six in one sentence. Link the design once per stage.
- Event names add nothing here: `gate.refused`, `raise.cap_hit`, `publish.refused`, `isolation.unavailable`, `merge.decision`, `patch.stale`.
- Field paths: `Policy.apps.<name>.triggers`, `areas[].maxTier`, `mergeTiers.*.require`. Say "the app's allowed triggers".
- Define once or drop: "ratchet", "reaper", "ring 0", "route `seat`", "merge base", "microVM".
