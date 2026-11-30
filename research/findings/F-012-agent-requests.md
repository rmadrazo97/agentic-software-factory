# F-012: Requests raised by agents — raise, don't act; a human accepts every one

> **Finding** · **ID:** F-012 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q25 · **Sources:** S-278 to S-290, with F-001, F-003, S-004, S-013, S-034 · **Feeds:** [agent requests design](../../docs/agent-requests/README.md), factory-as-code `Policy.ceilings`

## Conclusion
Products that let agents file work (scanners, AI reviewers, autofix bots) fail on noise, duplicates and unchecked claims; the ones that work cap volume, dedupe on the **target** rather than the wording, and attach **checkable evidence** [S-278, S-282, S-286, S-287, S-289]. Filtering too hard loses real findings [S-290], so we admit and rank instead of judging in the service.

The factory gives agents one `raise` action into the normal intake (F-008). The service enforces caps (`maxRaisedPerDay`, `maxOpenRaised`), an opaque dedupe key and three invariants: no run until a human accepts, no auto-merge for the fix, only a human clears `private`. Evidence is re-run by fixed checks. The human gate replaces loop counters and taint tracking. Everything else lives in the `raise` and triage skills.

## Changelog
- 2026-11-29: created from the Q25 research and three Fable reviews.
