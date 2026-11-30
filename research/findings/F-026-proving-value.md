# F-026: Proving value — client-pinned criteria, a before/after series, and an honest "cannot tell"

> **Finding** · **ID:** F-026 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q15 · **Sources:** S-496 to S-509, with S-394, S-429 to S-435 · **Feeds:** [value design](../../docs/value/README.md)

## Conclusion
Even large, careful trials of AI coding have wide confidence intervals [S-496, S-497]. Comparing adopters with non-adopters gives very different numbers from randomised trials [S-497]. Underpowered "wins" are usually false or inflated [S-502]. Credible pilots fix success criteria and a baseline in advance, avoid volunteer-only groups, and wait out the novelty period [S-500]. With no control group, a before/after comparison against the team's own history, checked on a fake start date first, is the honest tool [S-498, S-499]. Vendor ROI studies and outcome units often count estimated time, or silence, as value [S-503 to S-507]. Agent spend comes in jagged waves [S-508].

So the factory works like this:
- **Criteria first.** The client merges success criteria and a weekly baseline series under `.factory/value/` before the first lane opens.
- **Same script as delivery.** The service runs delivery's heartbeat script in a series mode.
- **A fixed verdict rule.** The verdict is better, no better or cannot tell, judged at week 24, with the first four weeks excluded.
- **A note per judging week.** It shows the all-in cost, with spend against a fixed reference. Saved time is shown as capacity, never as cash.
- **Sales sees only a tally of verdicts.**

## Changelog
- 2026-11-30: created from the Q15 research and three Fable reviews, checked against the framework values (ADR-0005).
