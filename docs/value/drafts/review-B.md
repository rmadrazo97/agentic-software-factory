# Review B (thinness): Proving Value v0

**Verdict:** `core:value` is not needed. Onboarding's report (criteria), delivery's heartbeat script (series, judgement) and one committed file per judging week (cost) close Q15.

## Issues

1. **Blocker (values 1, 5). `core:value` is a skill with no judgement, and it cannot reach its inputs.** The draft says "the script computes every number; the model writes none". By value 1 that is a fixed rule, so it belongs in the service. A `schedule` run sits in the sandbox: it cannot read the run log or review events (context invariant 4: a scheduled run gets counts computed by the service). So either the service computes after all ("Service change: none" is false), or the model relays numbers and the rule is a prompt promise. The run also queues at 80% of the cap (cost), so the note goes missing in the month it matters most. **Fix:** no skill. Delivery's script already runs over pre-install history at install; give it one series mode over any week range. At install it also writes the smallest detectable change and the placebo [S-498, S-502 lightest adoption]. At each judging week it opens one pull request with the verdict. Precedent: `core:handover` (delivery).

2. **Major. A monthly note is three times the source.** S-505 asks for one page **quarterly**. Monthly means twelve pull requests a year with hand-typed invoice lines (value 8). **Fix:** fee, seats, hosts and hourly rate are near-constant: enter them once in the criteria section, change them by pull request. The script adds run-log spend. The cost table appears in the judgement file at weeks 12 and 24, then every 12 weeks.

3. **Major. Variance and per-lane lines duplicate closed designs.** Actual against cap with the 80% and 100% notices is cost's event lines; spend per lane is number 6's lane breakdown (cost, delivery "detail behind each number's link"). "All lanes listed" also breaks delivery's three-people roll-up. **Fix:** pointers; the three-month band is one detail line behind number 6.

4. **Major (value 1). Random staggered order is built for a client we have not met.** It overrides the client's order and ignores readiness levels. **Fix:** one optional criteria line ("order: client's, or random where apps are comparable"); the apps-on against apps-off comparison is left to the client's analyst on the committed series.

5. **Major. §7 is not design.** It says so itself. **Fix:** one owner question citing S-503 and S-504.

6. **Minor. Criteria table: nine lines to six.** Keep outcome, judged numbers with direction, smallest detectable change (with placebo, both computed), judging weeks, other changes, "no better". "Expected dip" is fixed template text.

7. **Minor. Cut:** the reference percentages in §3 (research); CausalImpact and priors; in §5 the rows that restate delivery and the vision (keep vendor multipliers, cash or headcount, first four weeks, pooled record); spike 1 (delivery ruled "same script or none"); the Solo column, as one sentence.

## New against restated
- **Invariants:** none new after fix 1; four restated (same-rule baseline, no self-reported time, cost 1, no per-person numbers).
- **New "ours" constants:** five in v0; three after cuts (weeks 12 and 24; 90% interval; 12 weeks of 10 events).

## Surface after cuts
| | v0 | Proposed |
|---|---|---|
| Skill | `core:value`, one script, two templates | None |
| Service | "None" (untrue) | One mode on delivery's script |
| Onboarding report | One section | One section, six lines plus four cost constants |
| Files | Twelve a year | One per judging week |
| Delivery edits | One line | Baseline paragraph plus "judging weeks" |

Spec delta: none either way.
