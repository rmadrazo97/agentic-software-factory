# F-023: Code health — ratchets in the client's CI, checked against the merge base; cleanup through existing parts

> **Finding** · **ID:** F-023 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q30 · **Sources:** S-394 to S-407, with S-031, S-141 · **Feeds:** [code-health design](../../docs/code-health/README.md)

## Conclusion
AI adoption raises warnings and complexity, and the velocity gains fade [S-394]. Delivery stability falls as adoption grows [S-396]. Agents skip or game checks they are only told to run [S-400, S-395]. What works is a **ratchet**: freeze today's state and fail only on new problems [S-397, S-398, S-399]. Continuous cleanup works when fixed tools find the targets, the agent only edits, checks decide, and output is capped to review capacity [S-401 to S-405].

So the factory adds one required `code-health` check:
- it runs in the client's CI and compares the change with the merge base, so there is no committed baseline to reset
- its limits live in an always-human path under `.github/`
- a person sets the forge rule that makes it block merges; named people can bypass it with the forge's own bypass

Cleanup reuses existing parts: `raise` finds targets, `migrate` sweeps them, and the accepting person's lane caps the output. The check feeds one heartbeat number: health-gate trips. There is no spec change, no new skill and no new lane.

## Changelog
- 2026-11-30: created from the code-health research and three Fable reviews, checked against the framework values (ADR-0005).
