# Review C: real world and safety — delivery v0

Attacked as operator, client and red team. Blockers first.

## Blockers

**1. Line A fails value 9 if we leave abruptly.** The run log sits on our VM (vision §11) and the client gets "a dump at exit"; exit checks run "at contract end". Scenario: the solo operator is ill or the firm closes. No dump, no image, no checks; the outside backstop (operator model) holds a runbook, not the client's data.
*Fix:* nothing is produced at exit. On Line A a scheduled run-log dump and the pinned image go to client-owned storage from week one; `HANDOVER.md` is created at onboarding and kept current. The emergency-key drill also restores the last dump.

**2. Before and after are measured differently, in our favour.** Number 3 counts rollbacks and reverts; the baseline is "revert and hotfix rate", so fix-forward hotfixes vanish after install. Number 2 runs from `brief.accepted`; the DORA baseline runs from commit. If Q15 makes the heartbeat contract proof, this is a misleading claim.
*Fix:* compute "before" and "after" with one definition per number (count hotfix-labelled releases; or drop hotfixes from the baseline). Where definitions differ, show no "before".

**3. Small counts cause panic and wrong levers.** A solo app releases three changes a week. One rollback is 33%; two such weeks print "lower `maxOpenPRs`". Medians of two items swing wildly.
*Fix:* print the count beside every number; below 10 events use a rolling four-week window; the miss line needs the minimum count. Line text: "look at the linked items", then the lever.

**4. "Never per person" is false at small sizes.** At Solo, every number is the founder. In a startup, a lane with one reviewer makes "median wait to first review" that person's score; SMB sends 3 and 5 to on-call. The teach-back checklist, judged by us, sits in a pull request forever with the owner's name [S-430, S-433 forbid individual use].
*Fix:* suppress the lane breakdown when fewer than three people acted in it (app level only). Teach-back records only "done, date" plus context gaps raised; no per-person grading in git.

**5. Solo "named backup" is a name, not an owner.** S-426's survivors used the project and had push access. A backup with no access cannot stop or recover anything if the founder is away.
*Fix:* the backup holds emergency-key access and does one drill before exit. Record in the decision log that Solo fails the "understands" half of value 9; the values table currently says Pass.

**6. A client who never takes ownership has no end state.** Checks are tracker items with no deadline; nobody completes them. We either stay forever (B3 becomes mandatory in practice) or leave an unowned factory whose `autoMerge` tier keeps merging while nobody reads the digest. "Zero use for four weeks is a digest line" tells nobody.
*Fix:* (a) start the client-led change and "Needs you" primary in the first month, as S-424's "no handover phase" says; exit only confirms. (b) Exit with open checks is allowed but written in `HANDOVER.md`, and the exit pull request sets `mergeTiers.autoMerge` empty and the lanes to request-only. The client merges it; re-widening is their pull request.

## Major

**7. Gaming.** Acceptance (6) and review wait (5) both improve by rubber-stamping. Add no number: render 6 beside 3, as 1–2 are beside 3–4. State that auto-merged pull requests are excluded from 6.

**8. Post-exit duties have no doer.** "The drill continues" and the quarterly script need an owner: name them in `CODEOWNERS` for `.factory/**`; the existing "days since last drill" line is the alarm.

**9. Notional cost reads as a bill.** On flat-rate plans, show 7 and 8 as a share and trend, not currency.

## Minor

**10.** "Reads on the forge" scopes the digest; say the cost lines follow the same rule, so a contractor does not see client spend.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Window | Rolling 4 weeks | Weekly, count shown | Weekly |
| Breakdown | App only | App; lane at 3+ people | App and lane |
| Backup | Holds key, one drill | Second owner | Two per app |
| Open checks at exit | `autoMerge` off | The same | Per app |
| Line A dump | Weekly, client storage | The same | n/a (Line B) |
