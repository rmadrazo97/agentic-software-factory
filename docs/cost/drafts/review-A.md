# Cost and Routing v0 — Review A (correctness and alignment)

Two blockers, four majors, three minors.

## Issues

1. **Major: collides with [delivery](../../delivery/README.md), which is not in "builds on".** Delivery already ships heartbeat 7 "cost per merged change" and 8 "spend on unmerged work". The draft's four lines differ: accepted = merged pull request, not reverted (delivery: merged work-item keys); class = lane × trigger, app optional (delivery: per app); cost from the proxy log (delivery: harness figures); waste per run (delivery: per item). **Fix:** redefine delivery 7 and 8 in place, add only the month and efficiency lines, keep per app, count by work-item key.
2. **Blocker: value 5 holds only on half of spike 1.** Telemetry's fallback when Envoy cannot read `usage` is the harness result, which is evidence. Then invariant 1 is false; the draft's fallback covers only "cannot close a route". Per-call counts sit in a droppable memory queue (telemetry, Export), and traces are never read back (decision 26). **Fix:** the service writes priced totals per step to the run row (numbers, priced at call time); without `usage` at the proxy, say the hard stops are `timeoutMinutes` and the provider cap.
3. **Blocker: the monthly cap's protection is asserted, not structural.** The model map is in the client's git but outside the built-in always-human paths (`.factory/**`, `.github/**`, `CODEOWNERS`). Raising the cap or lowering `prices` widens spend, unreviewed. Agents makes map entries write-once. **Fix:** `prices` and `monthlyBudgetUsd` are read from the protected branch, on an always-human path; write-once covers tier → ID only.
4. **Major: `failed` at the limit contradicts agents.** There, a limit-stopped `core:verify` step leaves `factory/verify` unset: full review. **Fix:** a limit after green checks keeps the pull request; `failed` applies before it.
5. **Major: invariant 3 is unproven for harnesses.** S-420 covers one harness (default is OpenCode), which also switches models on safety flags by default; S-421 shows a weak-model role. **Fix:** add to agents spike 3; else word it "only model IDs mapped by the run's tier".
6. **Major: sources that do not say it.**
   - "Changing limits mid-run breaks the cache" [S-408] is about API task budgets; the draft itself resets the flag each step.
   - "Runs that reach the cap rarely pass" is not in S-410; 1.2 to 2.1× is derived.
   - S-412 recommends the tokens-per-minute alarm, and budgets only after a baseline. Mark both ours.
   - Overshoot [S-408] is one response *plus running subagents*.
   - S-029's six terms differ; S-417 is 1.6 to 2× per task, single run.
7. **Minor: wrong fields.** `dataBoundaries` is `{deny, history}`, no region. `maxLines` gates merge tiers. Runtime has no state reason: name `factory.reason`.
8. **Minor: p95 of passed replay items is censored by the current cap:** the rule only lowers; at ten items it is the maximum.
9. **Minor: uncovered cases.** Flat-rate plans (delivery: notional cost): the cap is not money. `session` lanes on people's own tools: spend unseen. Langfuse's prices and `prices` will disagree.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass after issue 1 |
| 2 | Same actions on every door | Pass |
| 3 | Vendor by configuration | Pass |
| 4 | Borrowed parts | Pass |
| 5 | Holds if fooled | **Fail until issues 2 and 3** |
| 6 | Finishes alone; widening human-merged | **Fail until issue 3**; queueing at the cap falls under "autonomy vs safe" |
| 7 | Non-engineer | Pass |
| 8 | Evidence from a run | Pass |
| 9 | Client owns | Pass |
