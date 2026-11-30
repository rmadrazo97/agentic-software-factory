# Review A — Phase 3 operating model (draft v0)

> 2026-11-30 · Lens: correctness, alignment, real-world flow

**Verdict:** numbers, invariant citations, cadences and failure paths match their sources (about 60 spot-checked). Two blockers, one missing gate; all three open points can close.

## Issues

1. **Blocker: stage 3 runs a tooled skill before accept.** `core:interview` "researches the repo" (F-008), yet stage 3 sits in state 2. Signals 2 and decision 23: triage is the only pre-accept run and has no tools.
   **Fix (open point 1, from existing rules):** triage drafts brief and route (model §4 state 2; journeys step 2). The member accepts the brief: intent plus acceptance criteria, which is what F-008 asks a human to approve. On Spec and Program routes, interview and spec are the run's first steps, after accept. Questions are the existing parked questions (model §4 state 5; waiting is free). `SPEC.md` is the first commit of the pull request. If the spec changes the acceptance criteria, "a changed brief needs a new approval" (signals) already applies. Program: the run publishes specs only; the owner's merge is F-008's "owner, before build"; each spec is then its own item and accept. No second gate. Move stage 3 to state 5 and reorder the table: triage, accept, spec, plan.

2. **Blocker: lane B has no path to a pull request.** §3 says lane B starts "not from an item" and that needed work is a raise that never auto-merges. That generalises the `alert` rule (decision 39). The spec lets lockfiles auto-merge on `dependency-update` and `security-update`, and signals 3 says a run with no work item publishes nothing. No design says how update, `ci-failure` or curator runs get a key, and signals 1 read literally would demand an accept.
   **Fix:** split the column into `alert` (as written) and other events. Needs one decision-log line; thinnest: the service opens the item from fixed event fields (no prose, so nothing to accept; signals "Event triggers" bullet), requester stamped per identity "Requester".

3. **High: decision 44's gate is missing.** "A change whose changed lines no test runs never reaches auto-merge"; with no coverage in CI, no code path enters `autoMerge` (business T3). Add to stage 9 and the gates table.

4. **Medium: open point 2 closes as "no plan gate".** A mid-run approval fails value 6's test and spends attention (value 8). F-007's contract is the accepted acceptance criteria. F-001 P1 "architecture": `core:plan`'s decision record lands in `context/decisions/`, a never-auto-merge path, so a person always merges it. The plan is read in review. Risky areas keep `areas[].maxTier`. Record one decision-log line.

5. **Medium: open point 3 is already decided.** Shadow promotion is "practice only; fields deferred" (I-020 verdict; spec, Deferred). Promotion is a human-merged Policy change (decisions 10, 44) on the client's own numbers (H2, decision 46). No veto window exists in any design; revert and the kill switch cover it. State this; add nothing.

6. **Low: "every merge becomes approve-merge" (§6, 8 weeks)** reads as lowering full review. Write "auto-merge becomes approve-merge", matching delivery 1.

7. **Low: pages.** Stage 11 and §8 say three; telemetry and operator model name a fourth (private raise from an alert run, stops nothing). Say "three errors plus one notice".

8. **Low: decision 45 absent.** A vendor approval product may be one more client-owned required status and never lowers a tier. One row in the fixed-checks table.

After these fixes, Open points holds only issue 2.

## Values tests
Passes 1–4 and 7–9. Value 5 fails until issue 1 is fixed; value 6 passes only with issue 4's answer.
