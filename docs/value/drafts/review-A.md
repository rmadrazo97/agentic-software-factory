# Review A: value v0 (correctness and alignment)

Citations to S-394, S-429, S-496 to S-501 check out. Issues:

1. **Blocker. `core:value` cannot read its inputs.** Only the service reaches Postgres (security, Stores), and delivery commits no post-install series ("No store"). A sandboxed `schedule` run has neither run rows nor weekly series. It also queues at 80% of the monthly cap (cost), so the note goes missing in an overspend month, and its numbers pass through a model run, so "the model writes none" is a prompt promise (value 5; value 1 puts fixed rules in the service). **Fix:** the judgement and note figures become a mode of delivery's heartbeat script, in the service; the skill keeps only templates. "Service change: none" becomes one script mode.

2. **Major. The smallest detectable change is understated.** S-502's 2.8 applies to the standard error of a *difference between two arms* (n ≈ 16σ²/δ²), at 95%. The draft applies it to the SE of one weekly mean (√2 too small), judges with a trend model (the level change at the break has roughly twice that SE again at 12+12 points), and uses a 90% interval. **Fix:** compute it from the judging model itself, by simulation or placebo splits on the pre-series [S-499 "simulate power a priori", S-498]; one level throughout.

3. **Major. The three words have no rule.** Nothing maps estimate and interval to improved / worsened / cannot tell, nor fixes model family (number 3 is a proportion: Poisson or binomial with offset, not least squares), autocorrelation handling, or exclusions. S-499 and S-502 name exactly these as after-the-fact choices. Three numbers × apps × two judging weeks multiplies false "improved". **Fix:** rule and model fixed in the script; one primary number in the criteria; week 24 is replication, and it governs.

4. **Major. The guard cannot guard.** At 10 changes a week and a 10% fail rate, twelve weeks give about ±4.5 points at 90% (my arithmetic): 10% → 14% reads "cannot tell". **Fix:** criteria state a not-worse margin and its detectable size; "cannot tell" on the guard blocks any "improved" claim.

5. **Major. Number 3 is not same-rule.** Delivery adds reopened items after install; S-499 warns of recording changes at the intervention. **Fix:** judge 3 by onboarding's rule on both sides; show the heartbeat version beside it. Also state that 7 falls mechanically as `mergeTiers.autoMerge` widens.

6. **Major. The stagger gives no usable contrast.** All apps are on within six weeks, inside the draft's own novelty window and expected dip, so "on vs not yet on" is never judged; two to four apps give randomisation no power (S-497 had 4,867 developers). Random order also collides with onboarding's readiness levels. **Fix:** cite it as S-499's multiple-baseline series, order random among ready apps only; or cut.

7. **Major. Week 12 has no origin.** Control-repo merge, first lane, or per app? The last staggered app has six post weeks. Weeks 1 to 4 are "never proof" yet sit in the judged series. **Fix:** week 0 per app; the criteria's lag excludes the first four weeks.

8. **Major. Cost mismatches.**
   - Flat-rate plan: the cap counts list price, "not money" (cost), so "fixed lines plus the cap" is no ceiling. Raised caps, steps finishing past 100%, and the review-minute "floor" also break it. Say "model spend at most the current cap".
   - "All lanes listed" breaks delivery's three-people rule: a one-person lane's spend is a per-person number.
   - Review cost needs cost's Σ review minutes, not heartbeat 7 (a ratio).
   - §7 deducts later-month reverts; cost's accepted change deducts in-window only.

9. **Minor.** No "by how much" line (S-500, S-502 minimum effect of interest), so "plausible effect" in §6 is undefined. The delivery edit leaves "A miss" comparing 3 and 4 with one figure, which §2 calls invalid. One placebo at 90% fails one time in ten by chance.

## Values
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass, after adding the rollout-order file and the series |
| 2 | Doors | Pass |
| 3 | Seams | Pass |
| 4 | Borrow | Pass, once issue 2 uses the package |
| 5 | Fooled agent | **Fail** (issue 1) |
| 6 | Autonomy | Pass |
| 7 | Non-engineer | Pass |
| 8 | Evidence | Fail until issue 3 |
| 9 | Client owns | Pass once the series is committed |
