# Review B (thinness): knowledge-v0

**Verdict:** the scope item ("do we cover Chase's model?") closes with about eight lines. The draft is about 35. No new invariant either way; spec delta none.

## Owner question 1: keep the in-PR lesson

| | In-PR lesson (today) | Strict flag-only (draft) |
|---|---|---|
| Extra human touches per lesson | 0: the reviewer who made the correction reads one more line | 2: an accept, then a second pull request |
| Extra runs | 0 | Triage plus a fix run |
| Budget used | None | The run's single raise (agent requests: one per run), `maxOpenRaised`, one of 3 digest slots, `maxOpenPRs` |
| Safety | Human-merged, never auto-merge, security 1 | The same |

The draft's own values row 5 says the rule is "quality, not safety". The tensions table then decides it: thin wins unless heavier closes a named safety gap. Chase's worry (contradictions in shared knowledge) is already met: the in-PR lesson is one line in the run's own narrowest `AGENTS.md`; shared files (`glossary.md`, `system-map.md`) change only through gaps and the review lane. S-517's "lightest adoption" keeps it too. Solo pays most under strict.

## Issues

1. **Blocker (values 1, 8). Change 4 removes the in-PR path.** Evidence above. A corrected run that already raised something cannot raise its lesson at all, so lessons are lost. **Fix:** keep the row. Drop the Solo edit in change 5.

2. **Major. "Only writer besides people" is false as written.** `core:onboard` drafts context, `core:plan` writes decision records (the draft's own exception), and with issue 1 the corrected run writes one line. **Fix:** say "one curator skill maintains shared context", not "only writer".

3. **Major. `sources` should be cut.** No client named it (value 1); it sits one letter from the existing `source` commit key (README line 51); the pull request that imports an exported page already records where it came from. **Fix:** cut both. `stale_after` has a use commit counts cannot see (dated facts, S-520): keep it as one clause in the Scheduled review row, or defer it.

4. **Major. The "Curator inputs" bullet restates closed rules:** invariant 4, telemetry, signals, security 1, and decision row "Traces have no read path". It also lists "accepted gaps" as an input without saying which trigger; on the schedule lane that is another run's text and contradicts "invariant 4, unchanged". **Fix:** delete the bullet. One Deferred line (already in change 5), and "the fix run starts from its own accepted brief".

5. **Minor. The "Curator, on an accepted gap" row duplicates "Raised gap"**. **Fix:** add to that row: "with a suggested line; the fix run loads `core:context-review`".

6. **Minor. The three-kinds table duplicates the file table** and "Facts go in context; steps go in skills". **Fix:** one sentence mapping Chase's names to ours.

7. **Minor. "One curator" bullet:** the 20-line cap is already in "No starvation". **Fix:** append [S-521] there.

8. **Minor. Pointers.** Keep the agents role-table row. Cut the onboarding line (S-517 marks it covered) and the agent-requests line (the `raise` skill already "says what to change").

9. **Minor. Owner question 2** is not an owner question: context already decided traces have no read path. Make it a follow-up: one reworded line in telemetry.

## What remains

Header sources; one naming sentence; one clause on the Raised gap row; [S-521] on the cap; optional `stale_after` clause; one Deferred line; one Decisions row; one role-table row; one decision-log entry.

New surface: none, or one optional key (draft: two). Paths removed: none (draft: one). Docs touched: 3 (draft: 5).
