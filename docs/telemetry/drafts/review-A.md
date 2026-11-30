# Review A (correctness) — telemetry v0

Confirmed against the records: endpoint, Basic auth, no gRPC, Baggage, environment rule, key permissions, retention availability, deletion, licence, regions, seven containers, langfuse-lite, harness findings, 15 events.

## High

1. **The brief leaves by default; other designs say it does not.** Security's blast-radius row: the backend gets "names and decisions only", no residual. Signals masks triage input and published text, not the brief; it admits names survive in briefs. So "already pattern-masked by signals" is unsupported and invariant 5 exports personal data to a third party by default. **Fix:** default exports work-item key only; brief moves under `capture: content`.
2. **Sandbox can forge `langfuse.*` keys.** These always win [S-363]. The draft overwrites identity only. A sandbox span can set `langfuse.observation.type=guardrail`, `level`, tags, or `langfuse.trace.public` (shareable by URL), and can send another run's trace ID if derived from the run ID. **Fix:** Collector deletes every `langfuse.*` key on sandbox spans and drops spans whose trace ID does not match the run header. Add to invariant 2.
3. **Masking is a deny-list.** Content arrives as `gen_ai.prompt`, OpenInference `input.value`/`output.value` (what the Claude Agent SDK instrumentor emits, not `gen_ai.*`), `gen_ai.tool.call.arguments`, span events, status messages; unmapped attributes are still stored [S-363, S-366]. **Fix:** an allow-list of attribute keys for sandbox spans; drop span events.
4. **"Batch is dropped" is unsourced for a Collector.** S-364 records it for the Python SDK hook only. **Fix:** mark *(spike)*; name the processor error mode.
5. **Events "under their step" does not fit the list.** `isolation.unavailable`, `gate.refused` (trigger, unaccepted item), `brief.accepted`, `merge.decision`, `raise.cap_hit`, app-level `kill_switch` have no step or no run; the daily trace names four only. Security's minimum attributes (`run`, `requester`, `agent`, `work_item`) cannot hold for them. **Fix:** parent is the run span, else the daily trace; follow-up to security.

## Medium

6. **Missing `x-langfuse-ingestion-version: 4`.** Without it data lags up to 10 minutes [S-363]; breaks "visible at once" and tamper "at once".
7. **`security` is a trace tag** that must be on every span [S-363]; a Collector cannot tag spans already sent. Trace-level tag plus inferred `ERROR` (span status) means a failed tool call in a tagged trace fires Tamper. `origin` is per span: use `langfuse.observation.metadata.origin`. **Fix:** alert on observation name or metadata `event`, with `origin` not `sandbox`; or make the boolean score the default.
8. **Run header alone cannot yield requester, lane, work item.** **Fix:** the service sets all identity headers on the run's Envoy.
9. **Zero-length root span cannot later carry outcome, cost, turns.** Ended spans are immutable. **Fix:** a closing `run.end` span; extend the spike.
10. **Retention.** Example hardcodes 90 while the conflict is open; signals' 30 governs anything holding briefs. On Hobby, viewing stops at 30 days [S-364]: the delete job may not see older traces. **Fix:** default 30; Hobby ≤ 30.
11. **SMB column contradicts itself.** `TELEMETRY_ENABLED=false` cannot apply with an Enterprise key [S-365].
12. **Collector route breaks the egress contract** (runtime: the service side is unreachable; `egress.denied internal`). **Fix:** name the exception in runtime and identity; cap spans per run against flooding.
13. **`credential.injected` is one span per proxied request**, model calls included. **Fix:** one count per step and name.

## Low

14. Monitor-the-monitor watches exports, not disabled automations; a disabled automation also silences `NO_DATA`. Fix: a digest heartbeat.
15. Alert quota is per organisation: 2 on Hobby [S-367]. Matters if we hold the account (open question 1).
16. langfuse-lite has no access control, dashboards or compatibility guarantee, and phones home unless `DO_NOT_TRACK=1` [S-365]: it cannot test alerts or key scopes.
