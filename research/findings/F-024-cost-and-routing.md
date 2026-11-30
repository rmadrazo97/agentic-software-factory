# F-024: Cost and routing — cost per accepted change from the proxy log; hard caps that fail closed; fixed model tiers

> **Finding** · **ID:** F-024 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q4, Q31 · **Sources:** S-408 to S-421, with S-388 to S-393, S-029 · **Feeds:** [cost design](../../docs/cost/README.md)

## Conclusion
An agent-written change costs anything from cents to tens of dollars in tokens. Failed runs cost more than successful ones, and reviewer time costs more than tokens [S-410, S-413, S-414]. FinOps practice counts cost per successful outcome, failures included, and sets budgets only after a baseline [S-412]. Harness budget flags can overshoot [S-408]. Routing research shows no router beating one strong model on agentic coding. The savings came from cheaper handoffs and cascades, which are slower and less proven [S-415 to S-419].

So the factory works like this:
- **Measure:** cost per accepted change counts proxy-logged model spend (failed runs included) plus review minutes. Each call is priced once and stored on the run row.
- **Per-run cap:** the run's proxy enforces it. Until reading usage at the proxy is proven, it counts calls instead.
- **Monthly cap:** the last 20% is reserved for accepted briefs and alerts.
- **Unpriced models** don't start.
- **Model map:** read from the protected branch.
- **Routing:** fixed tiers per lane, with no router and no silent fallback.
- **Benchmarks:** the client's own replay set (F-019).

## Changelog
- 2026-11-30: created from the cost and routing research and three Fable reviews, checked against the framework values (ADR-0005).
