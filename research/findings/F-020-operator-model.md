# F-020: Team and operator model — a builder and an owner per client; no standing access; business hours with a safe stop

> **Finding** · **ID:** F-020 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q32, Q16 · **Sources:** S-450 to S-463 · **Feeds:** [operator model](../../docs/operator-model/README.md)

## Conclusion
AI-heavy service firms put a builder and a delivery owner on each client, with one manager over the portfolio, and turn field work into reusable configuration rather than per-client forks [S-450 to S-453]. The real limit is senior review capacity [S-455, S-456]. Single-tenant fleets give operators no standing access: grants are per tenant, short and logged, and break-glass is drilled [S-457, S-463]. Releases roll out in stages [S-458, S-461]. The Kaseya breach shows what a fleet-wide push channel costs [S-460]. Honest 24/7 cover needs about eight people [S-462].

So the factory has these rules:
- Line A hosts live in the client's own cloud account by default.
- Every `.factory/**` change needs a client code owner's co-approval.
- Host access is a 30-minute grant per client.
- Releases go through two manually promoted rings.
- Response is in working hours, and the factory stops safely and queues work.
- If a solo operator is absent, pages also go to the client.

No spec change is needed.

## Changelog
- 2026-11-30: created from the Q32 research and three Fable reviews, checked against the framework values (ADR-0005).
