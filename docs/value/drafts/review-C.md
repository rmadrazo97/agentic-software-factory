# Review C: real world and safety (value, draft v0)

Sound core. Four blockers, none needing new surface.

## Blockers

**1. An agent holds the pen (value 5 fails).** `core:value` runs in a sandbox and opens the note, so a fooled agent can edit the script's output before committing. *Scenario:* a poisoned issue makes the note read "improved"; the client merges it unchecked. **Fix:** no skill. The fixed script runs as a job in the client's CI, like `code-health`, and commits its own output.

**2. Criteria and series can change after install.** Nothing pins them. **Fix:** keep both under `.factory/**` (always-human). The script reads them at the last commit before the first run row, otherwise prints "criteria amended on <date>".

**3. Judged numbers can be moved, and one is biased by rule.**
- Number 3 adds reopened items only after install (delivery): a built-in step up, a false "worsened". **Fix:** judge the same-rule variant (reverts, hotfixes); show reopens beside it.
- *We game:* small or auto-merged changes swell the denominators of 3 and 7. **Fix:** judge lanes with a human-accepted brief; show the lane mix.
- *Client games, if "no better" means no fee:* slow reviews (4), reopened items, a higher hourly rate. **Fix:** 4 and 7 are labelled "client-controlled" and never trigger a contract term alone; the rate is fixed in the criteria.

**4. The contract's proof is empty for the main market.** Solo is "cannot tell" by design; new products and push-to-main founders have no series. Owner question 1 still makes week 12 the proof. *Scenario:* a founder pays twelve weeks for "no conclusion possible". **Fix:** "No better" becomes two required lines, "worsened" and "cannot tell or no history", each with a pre-agreed term built on absolute facts (revert count, spend under cap, delivery's exit checks). While either is blank, every note prints "no term agreed".

## Major

**5. Stagger contradicts §5.** Two weeks apart gives a 2-to-6-week comparison, inside the novelty window the draft bars. **Fix:** cut the default; offer it only where a client holds an app back 12 weeks.

**6. Season and same-time changes.** Twelve pre-weeks cannot show seasonality; an October install is judged over December. **Fix:** holiday and freeze weeks named in the criteria and excluded on both sides; verdict wording is always "since install (factory, onboarding fixes, listed changes)"; a listed change inside the post window forces "cannot tell" for that number.

**7. The ceiling moves.** The cap rises by a one-line pull request and cost re-sizes it to 120%. **Fix:** show each cap change with its date; the ceiling uses the period's highest cap; show days at 80% or more. Say "known costs, at least", not "all-in": review minutes are a floor.

**8. Sales headline.** "Pooled" will become one percentage; clients who left early vanish; §3's 21% will be quoted, though its interval includes zero [S-496]. **Fix:** one publishable form, a tally: started / reached week 12 / improved / worsened / cannot tell / left early. No pooled effect size. Client results need written consent.

## Minor

9. "2.8 × standard error of the weekly mean" understates a before-and-after difference by about √2, in our favour.
10. Forge history changes, so a rerun may not match: the committed series is the evidence.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Contract term rests on | Absolute facts (fix 4) | Number 3, same rule | Number 3 per app |
| Design | Before and after, or none | Before and after | Hold-out app if offered |
