# Review C: real world and safety — delivery v0

## Blockers

**1. Line A fails value 9 if we leave abruptly.** The run log sits on our VM (vision §11); the client gets "a dump at exit" and checks run "at contract end". If the solo operator falls ill, there is no dump, image or check; the outside backstop holds a runbook, not the data.
*Fix:* nothing is produced at exit. On Line A a scheduled run-log dump and the pinned image go to client-owned storage from week one; `HANDOVER.md` starts at onboarding. The 90-day drill restores the last dump.

**2. Before and after use different definitions, in our favour.** Number 3 counts rollbacks and reverts; its baseline is "revert and hotfix rate", so fix-forward hotfixes vanish after install. Number 2 starts at `brief.accepted`; the DORA baseline starts at commit. As contract proof (Q15) this misleads.
*Fix:* one definition per number on both sides; where that is impossible, show no "before".

**3. Small counts cause panic.** At three releases a week, one rollback is 33%; two such weeks print "lower `maxOpenPRs`".
*Fix:* print the count beside every number; below 10 events use a rolling four-week window, and the miss line needs that minimum.

**4. "Never per person" is false at small sizes.** At Solo every number is the founder. A one-reviewer lane makes review wait that person's score. The teach-back checklist, judged by us, stays in a pull request under the owner's name [against S-430, S-433].
*Fix:* no lane breakdown when fewer than three people acted in it. Teach-back records "done, date" and the context gaps raised; no grading in git.

**5. Solo "named backup" is a name, not an owner.** S-426's survivors used the project and had push access. A backup without access can stop or recover nothing.
*Fix:* the backup holds emergency-key access and does one drill before exit. Record in the decision log that Solo fails the "understands" half of value 9; the values table says Pass.

**6. A client who never takes ownership has no end state.** The checks have no deadline. We stay forever (B3 becomes mandatory in practice), or leave an unowned factory whose `autoMerge` tier keeps merging while nobody reads the digest; "zero use" is a digest line to no reader.
*Fix:* (a) start the client-led change and "Needs you" primary in month one, as S-424 says ("no handover phase"); exit only confirms. (b) Exit with open checks is allowed, written in `HANDOVER.md`, and the exit pull request empties `mergeTiers.autoMerge`. The client merges it; widening again is their pull request.

## Major

**7. Gaming.** Acceptance (6) and review wait (5) both improve by rubber-stamping. Add no number: always render 6 beside 3, and exclude auto-merged pull requests from 6.

**8. Post-exit duties have no doer.** "The drill continues" and the quarterly script need named owners: the two `CODEOWNERS` of `.factory/**`. The existing "days since last drill" line is the alarm.

**9. Notional cost reads as a bill.** On flat-rate plans show 7 and 8 as share and trend, not currency.

## Minor

**10.** Cost lines need the same forge-read scope, so contractors do not see spend.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Window | Rolling 4 weeks | Weekly, count shown | Weekly |
| Breakdown | App only | Lane at 3+ people | App and lane |
| Backup | Holds key, one drill | Second owner | Two per app |
| Open checks at exit | `autoMerge` emptied | The same | Per app |
