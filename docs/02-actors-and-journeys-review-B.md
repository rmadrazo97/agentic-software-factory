# Review B — Actors & Journeys (thinness and readability)

**Verdict:** the content is right, the form is too heavy. 4,467 words, twice the vision; 21 tables, most five or six columns. Unreadable on a phone. Target: about 1,800 words.

## Keep

- **Summary** (line 6). Plain, complete, two minutes.
- **§5 Moments of truth.** The best section. Move each line under its journey heading, as the opening sentence.
- **§7 Gaps.** Short and honest.

## Cut, or replace with a pointer

- **Status line (line 3).** One 110-word sentence. Keep status and date; move sources to a closing "Sources" list.
- **§1 Terms.** Restates ADR-0003, F-005, F-006 and factory-as-code. Keep one line per term, no field names (`Policy.levels`, `areas[]`), and link.
- **§3 By company size.** Sixteen rows copied from nine "Defaults per size" tables; this will drift. Keep the rows that change *who does what* (Founder, Accepts briefs, Certifies context, Non-engineers, Customer reply). Point to the designs for sign-in, caps, digest, heartbeat, verdict, exit and shadowing.
- **§6 What each actor sees.** "The same block" appears six times. Replace with three sentences: everyone reads one digest, filtered by what they can read on the forge; "Needs you" shows what waits on that person; agents and customers see nothing. Keep the "Rules that hold for every reader" line.
- **"Can never" on human rows.** Restates security and identity. Keep it for the non-human table, where it is the point.
- **ID noise in cells:** "(P15)", "K2, K3", "decision T1", "decision 10", "model C1", "model flow (b)", "signals 2", "security 5", "cost number 6", "Delivery invariant 1", "Line A hosts", `patch.stale`, `areas[].maxTier`, `dataBoundaries.deny`. Say the rule in words; cite once per journey in the "Designs:" line.

## Restructure

1. **One core loop, stated once.** Request → triage drafts a brief → a member accepts → sandbox run → pull request with evidence → fixed checks pick the tier → client's CI deploys. J4 is this loop. J6 steps 3–7, J7 steps 3–6 and J9 steps 5–6 repeat it. Those journeys should show only their entry and what differs (J6: masked text, a person replies; J7: evidence re-run, three-item queue; J9: quotes checked, "not found").
2. **Journeys as numbered lists, not six-column tables.** One line per step: "**Founder** signs off go-live. No run deploys." Drop the Door and Artefact columns; name them only when they matter.
3. **Merge J2 and J3.** J3 step 4 already calls `core:onboard`. One journey, "Starting: existing code or new product", with a short fork.
4. **Split J10.** The title lists four things. Make "Weekly rhythm" (steps 1–4) and "Verdict and exit" (steps 5–8).
5. **Add one failure journey.** Nothing shows a failed run, a budget cap reached, or the kill switch.
6. **Fix "level".** It means Ship/Build/Propose in §1 and readiness 1–4 in J2, J3 and "Level 4 apps". Always write "readiness level" for the second.
7. **Actor tables:** three columns (Actor, Wants, Limits).
