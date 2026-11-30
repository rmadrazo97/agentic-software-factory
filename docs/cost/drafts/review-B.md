# Review B (thinness): Cost and Routing v0

**Verdict:** the core is thin: count at the proxy, one run cap, one monthly cap, fixed routing. Value 1 fails on duplication.

## Issues

1. **Blocker: the heartbeat duplicates delivery.** Delivery numbers 7 ("cost per merged change") and 8 ("spend on unmerged work") already exist, per app, with lanes as a breakdown, read from the run log. This draft defines both again with another class (lane × trigger), another acceptance rule (not reverted) and another seat rule (delivery shows notional cost on flat-rate plans; here seats are excluded). **Fix:** no new digest lines. Cost supplies the definition behind delivery 7 and 8 as a one-line amendment each, and adds one line only: month spend against the cap. Cache share and limit stops go to the backend view.

2. **Major: invariant 3 (one model ID at the proxy) is not a cost rule.** A wrong-model call is still counted and capped by invariant 1. Refusing it is new proxy behaviour with no named client; harnesses that call a small helper model would break. **Fix:** cut it. The spike-1 fallback ("counted, not refused") becomes the design. If pin integrity needs it, it is one line under agents invariant 2.

3. **Major: review minutes are a part we write.** Sessionising forge events with a 10-minute gap is a new estimator, unproven (spike 2), next to delivery 5 (review load and wait). **Fix:** v1 reports model dollars only, beside delivery 5. Keep review minutes as one follow-up line, reopened when a client asks to price review.

4. **Minor: two monthly thresholds.** "No new replay at 80%" is a second gate. **Fix:** 80% is a notice only; one gate at 100%.

## Cut list (2,335 → about 1,080 words)

| Section | Now | Target | How |
|---|---|---|---|
| Service vs skill | 106 | 0 | Restates the summary and invariants |
| Cost per accepted change | 334 | 110 | Formula, three input rows, "not counted" line |
| Budgets | 463 | 240 | Two tables stay. Cut the runtime rows and the security backstop; "why no field" in one sentence |
| Caching and batch | 154 | 50 | One sentence with sources |
| Routing | 272 | 90 | Pointer to agents; one sentence of no-router evidence; escalation one line |
| Benchmarks | 51 | 15 | Pointer to agents Scoring |
| Heartbeat | 130 | 30 | Issue 1 |
| Invariants | 66 | 40 | Two |
| Defaults | 148 | 90 | Run limits, monthly cap, after 30 days |
| Values check | 198 | 110 | Shorter cells |
| Summary, surface, spikes, questions | 302 | 290 | Question 1 is security's: pointer |

## Invariants: new vs restated

| Draft | Status |
|---|---|
| 1. Spend counted by the service; route closes at the cap | **New.** Keep |
| 2a. Past the monthly cap no step starts | **New.** Keep |
| 2b. Commits exported before a sandbox is destroyed | Restated (runtime). Pointer |
| 3. One model ID per proxy | Cut (issue 2) |

## Spec delta
**None**, as drafted. Model-map keys `prices` and `monthlyBudgetUsd` are deployment config, like `retiresOn`. After the cuts: two keys, two cache counts, two reason values, one digest line, one notice, two invariants, one spike.

## Values
Fail: 1 (issues 1 to 3) and 4 (issue 3). Pass: 2, 3, 6 to 9; 5 on spike 1.
