# Review A: value v0 (correctness and alignment)

Citations to S-394, S-429 and S-496 to S-501 check out. Issues:

1. **Blocker. `core:value` cannot read its inputs.** Only the service reaches Postgres (security), and delivery commits no post-install series ("No store"). A sandboxed `schedule` run has neither. It queues at 80% of the monthly cap (cost), and its numbers pass through a model run: "the model writes none" is a prompt promise (value 5). **Fix:** judgement and note figures become a mode of delivery's heartbeat script, in the service; the skill keeps templates only.

2. **Major. Smallest detectable change is understated.** S-502's 2.8 applies to the standard error of a *difference between two arms* (n ≈ 16σ²/δ²), at 95%. The draft applies it to one weekly mean (√2 too small), judges with a trend model (the level change at the break has about twice that SE again at 12+12 points), and uses a 90% interval. **Fix:** compute it from the judging model, by simulation or placebo splits on the pre-series [S-499, S-498]; one level throughout.

3. **Major. The three words have no rule.** Nothing maps estimate and interval to a word, or fixes the model family (number 3 is a proportion, not least squares), autocorrelation handling or exclusions [S-499, S-502]. Three numbers × apps × two judging weeks multiplies false "improved". **Fix:** rule and model fixed in the script; one primary number; week 24 is the replication and governs.

4. **Major. The guard cannot guard.** At 10 changes a week and a 10% fail rate, twelve weeks give about ±4.5 points at 90% (my arithmetic): 10% → 14% reads "cannot tell". **Fix:** criteria state a not-worse margin; "cannot tell" on the guard blocks any "improved".

5. **Major. Number 3 is not same-rule.** Delivery adds reopened items after install; S-499 warns of recording changes at the intervention. **Fix:** judge 3 by onboarding's rule on both sides. Also state that 7 falls mechanically as `mergeTiers.autoMerge` widens.

6. **Major. The stagger gives no usable contrast.** All apps are on within six weeks, inside the draft's own novelty window, so "on vs not yet on" is never judged; two to four apps give randomisation no power (S-497: 4,867 developers). Random order collides with onboarding's readiness levels. **Fix:** cite it as S-499's multiple-baseline series, random among ready apps only; or cut.

7. **Major. Week 12 has no origin.** Control-repo merge, first lane, or per app? The last staggered app has six post weeks, and weeks 1 to 4 are "never proof" yet sit in the judged series. **Fix:** week 0 per app; the stated lag excludes the first four weeks.

8. **Major. Cost mismatches.**
   - On a flat-rate plan the cap counts list price, "not money" (cost), so "fixed lines plus the cap" is no ceiling.
   - "All lanes listed" breaks delivery's three-people rule: a one-person lane's spend is a per-person number.
   - Review cost needs cost's Σ review minutes, not heartbeat 7 (a ratio).
   - §7 deducts later-month reverts; cost's accepted change deducts in-window only.

9. **Minor.** No "by how much" line (S-500, S-502), so §6's "plausible effect" is undefined. One placebo at 90% fails by chance one time in ten.

## Values
| # | Result |
|---|---|
| 1 | Pass, after counting the order file and the series |
| 2, 3, 6, 7 | Pass |
| 4 | Pass, once issue 2 uses the package |
| 5 | **Fail** (issue 1) |
| 8 | **Fail** until issue 3 |
| 9 | Pass once the series is committed |
