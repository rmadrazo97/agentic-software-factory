# Review A — delivery v0 (correctness and alignment)

## Issues

1. **Blocker. Cost (7, 8) has no trusted source in the run log.** Telemetry puts only the *harness result* cost on the step row, trust "Evidence" (sandbox-reported). Proxy-log tokens ("Truth") sit in a bounded memory queue and are priced by Langfuse, not the service. Decision 26 bars reading traces, so 7 and 8 are sandbox-reported under a "measured from events" footer. The sibling [cost](../../cost/README.md) draft counts spend from the proxy log. **Fix:** define 7 and 8 by pointer to cost ("cost per accepted change", "waste"). Until cost closes, label 7 and 8 "harness-reported".
2. **Blocker. Two heartbeats.** Cost adds four heartbeat lines (denominator: merged and not reverted, all runs in the class); code-health sends two more. Delivery's 7 and 8 use other definitions (merged keys; closed or open past 30 days). Eight numbers become fourteen. **Fix:** delivery owns the list; cost and code-health supply rows.
3. **Major. Lead time (2) has no start for autonomous lanes.** `brief.accepted` fires when "a member accepts a brief". `schedule`, `alert`, `ci-failure` and `dependency-update` start from event fields, not items (signals). **Fix:** start = `brief.accepted`, else run start.
4. **Major. Release data (1, 2, 3).** (a) Where the tracker releases natively (Linear Releases) there is no comment. (b) Cross-app items get comments only; a person completes them (decision 21). (c) Rollback reopens the item, so completion time moves. (d) Signals chose a CI job so that "the service learns nothing about deploys", and the step "is not an invariant". **Fix:** count item completion and reopen through the tracker door (status only); record the reversal of (d) in the decision log.
5. **Major. Review load (5) is not computable per app.** `maxOpenPRs` is a Lane field; lanes span apps. If the service enforces it, the ratio never exceeds 1.0, so the miss line never fires. **Fix:** show per lane; trigger on wait above baseline.
6. **Major. "Before" columns are not like-for-like.** Onboarding has merge frequency, revert rate per merge and DORA commit-to-deploy. **Fix:** mark 1 to 3 "no comparable before"; the first four weeks are the reference.
7. **Major. Runs without a work item** (`ask`, replay, onboarding, pre-accept triage) drop out of "summed per work-item key", yet 8 uses "the week's cost". State the denominator.
8. **Major. `HANDOVER.md` conflicts with new-product.** The template lives in `core:new-product` with other contents. Moving it edits a closed design. **Fix:** leave it; `core:handover` appends a section.
9. **Major. "Service image (vision §11.3)".** §11.3 is the open IP question, not a grant. Value 9 depends on it. Add as owner question.
10. **Minor.** Acceptance "14 days": S-435 defines 30; mark "ours". S-426: 53% of new maintainers *used* the project; push access was a barrier, not a survival trait. "Readable on the forge" is `ask`'s rule; the digest has none yet.

Confirmed: decision 26, `session.id` = work-item key, 12 months, opaque IDs, S-057, S-429, S-434, S-435 (5.3×), always-human levers.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Fail: cost and code-health lines uncounted (2); tracker comment read is new (4) |
| 2 | Doors | Pass |
| 3 | Seams | Pass |
| 4 | Borrow | Pass |
| 5 | Fooled agent | Fail for 7 and 8 (1) |
| 6 | Autonomy | Pass |
| 7 | Non-engineer | Pass |
| 8 | Evidence | Fail until 1, 3, 4 are fixed |
| 9 | Client owns | Conditional on 9 |
