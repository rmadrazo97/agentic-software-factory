# Review B (thinness) — Telemetry draft v0

**Verdict.** Smallest design: *the service exports run, step and security-event spans straight to Langfuse over OTLP/HTTP with the OTel SDK's batch exporter.* No Collector, proxy route, masking stage or delete job in v1. Every run is traced and all 15 events arrive.

## Why the Collector is not needed in v1
The Collector stamps sandbox spans, masks content and holds the key. All three jobs exist only because of **harness spans**, which the draft calls optional, unverified for the four harnesses, and never the source of cost or turns.

- Without them the sandbox emits nothing: nothing to stamp.
- The service builds every attribute from fixed fields: nothing to mask.
- The service already holds the App and model keys; a write-only ingest key adds no new trust.

A Collector, when wanted, is a different endpoint value: no second design.

## Cut
| Cut | Why | Where it goes |
|---|---|---|
| Collector at Solo and Startup | Above; runtime gains no container | Add-on with harness spans or a SOC export |
| Harness spans, Envoy OTLP route, `origin: sandbox`, two spikes | Optional detail costing a container, a route and two invariants | Learning-loop offer (open question 2) |
| `capture: content`, masking and fail-closed batches | Nothing to mask | Same offer |
| The brief on the run span | Security: the backend holds "names and decisions only"; the run ID links to the run log | Nothing |
| Delete job and its full-access key | With no text, a trace holds one opaque ID; deleting the mapping row anonymises it | SMB runbook note |
| `retentionDays` | No job reads it | Backend setting |
| `security.blocked` score | Langfuse-specific, for a spike that may pass | Only if the spike fails |
| "Silence" alert; Solo alerts | Nobody reads alerts at Solo (security); the digest and health endpoint cover it | Two alerts from Startup up, as a checklist |

## Keep
- One run, one trace; trace ID from the run ID; session = work-item key; user = opaque requester ID.
- Step spans with cost and turns from the harness result.
- Security events as zero-length spans; a daily service trace for events without a run.
- Neutral attributes; no export is valid, because the run log is the record.
- "Not audit, not enforcement"; no automatic kill.

## Invariants: three, not seven
1. The sandbox holds no telemetry key and emits no telemetry.
2. The service exports only fixed fields: names, opaque IDs, hosts, counts and reason codes. No free text.
3. Events are written to the run log first; export never blocks, delays or fails a run.

Draft 3 is security 8, 7 is security 2, 6 is security's deployment rule: link, do not restate. Draft 1, 2 and 5 return with the harness-span add-on.

## Config
Standard OTel SDK variables, not a new block: `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` (from the secret store), `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=…`. Unset means no export. No manifest field.

Open point: the `langfuse.*` copies lived in Collector config. Thinnest answer: one switch, `telemetry.exporter: langfuse | otlp`, turning on a fixed alias table in the service. *(Spike: which neutral keys Langfuse maps natively.)*

## What this cut costs
No per-model-call or per-tool view in Langfuse at v1: debugging a step means the run log and harness output. If that view is why the owner chose Langfuse, keep the Collector, call it the price of harness spans, and cut the brief, the delete job, the score and `capture`.
