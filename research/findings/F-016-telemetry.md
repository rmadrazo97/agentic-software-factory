# F-016: Telemetry — the service exports plain OpenTelemetry to Langfuse; the sandbox emits nothing

> **Finding** · **ID:** F-016 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q28, D6 · **Sources:** S-363 to S-367, with S-271, S-034 · **Feeds:** [telemetry design](../../docs/telemetry/README.md), [security events](../../docs/security/README.md)

## Conclusion
Langfuse accepts standard OpenTelemetry traces over OTLP/HTTP and maps `langfuse.*` and `gen_ai.*` attributes onto traces, sessions and tags [S-363]. Its free tiers lack server-side masking, retention and audit logs [S-364]. Every documented harness setup puts the Langfuse key where the agent can read it [S-366]. Langfuse is telemetry, not enforcement, and has no anomaly detection [S-366, S-367].

So the service exports traces itself: one run is one trace, with model calls recorded at the run's proxy and every security event as a span. It exports an allow-list of fixed fields and never sends the brief, prompts or code. The client owns its Langfuse organisation and gets a send-only key. Retention is 30 days. Security events are replayed from the run log if export fails, and the service pages people itself. There is no new component and no manifest field. Configuration uses the standard `OTEL_*` variables, plus five invariants.

## Changelog
- 2026-11-29: created from the Langfuse research and three Fable reviews (owner's decision: Langfuse is the default backend).
