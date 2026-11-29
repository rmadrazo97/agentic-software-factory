# Telemetry — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Research: Q28, D6 (S-363 to S-367, with S-271, S-034) · Builds on: [security](../security/README.md), [identity](../identity/README.md), [runtime](../runtime/README.md), [signals](../signals/README.md), [factory-as-code](../factory-as-code/README.md), [decision 13](../decisions/README.md), ADR-0002. Collector behaviour marked *(spike)* is not yet in a source record.

## Summary
The factory emits **plain OpenTelemetry traces**; **Langfuse is the default backend** (decision 13). One run is one trace. The service writes the run, its steps and every security event; the harness adds model and tool calls. Everything passes through **one OpenTelemetry Collector** beside the service: it stamps identity, masks, holds the only backend key and exports. No key enters a sandbox. By default no prompt, code or customer text leaves: the approved brief is the only text. Telemetry serves debugging, cost, learning and alerting. It is not the audit record (the run log is) and not enforcement [S-367, S-366]. New surface: one container, one block of deployment config, no manifest field, seven invariants.

## Service vs skill
**The service** emits runs, steps and security events and renders the Collector config. **The Collector** stamps, masks and exports. **Skills** decide nothing; a learning-loop skill may later read traces [S-034]. **People** choose region and plan, read alerts and answer deletion requests.

## What is traced
| Level | Content | Emitted by | Trust |
|---|---|---|---|
| Run | Lane, agent, app, trigger, outcome, total cost and turns | Service | Truth |
| Step | One sandbox lifetime: duration, exit status, tokens, cost, commits exported | Service | Truth |
| Model call | Model, tokens, duration, status (`gen_ai.*`) | Harness, in the sandbox | Evidence |
| Tool call | Tool name, duration, status | Harness, in the sandbox | Evidence |
| Security event | The 15 events of [security](../security/README.md), with its minimum attributes | Service; for proxy events, the service from the proxy's log | Truth |

- **Hierarchy** (F-001): trace → step → harness → generations and tool spans. Security events are zero-length spans under their step: Langfuse ingests traces, not OTel logs [S-363].
- **The root** is a zero-length `run` span sent at start, so a run that waits for days is visible at once *(spike: rendering)*.
- **Events without a run** (bad webhook signature, `operator.access`, `patch.stale`, factory-level `kill_switch`) go on one service trace per day.
- **Harness spans are optional detail.** Coding-agent CLIs mostly do not emit OTel; the Claude Agent SDK needs the OpenInference instrumentor [S-366]. Cost and turns per step therefore always come from the harness result, written by the service *(spike: the four harnesses)*. We do not use the transcript-reading hooks: they put a key where the agent runs and fail open [S-366].
- **Context version.** No integration captures context files [S-366]; the service records the `.factory/` and app commits.

## Mapping onto Langfuse
Emitters write neutral attributes (`factory.*`, `gen_ai.*`, `session.id`, `user.id`, `deployment.environment.name`). The Collector's Langfuse pipeline copies them to the `langfuse.*` keys that Langfuse filters on [S-363]. Langfuse names live in Collector config only.

| Langfuse field | Value | Why |
|---|---|---|
| Project | One per client; one ingest key | Keys are bound to a project [S-363, S-365] |
| Trace | One run; trace ID derived from the run ID | Run log, commit run link and trace match without a lookup table |
| Trace name | `<lane>/<agent>` | Readable lists |
| Session | Work-item key | All runs of one item together; deletable as a unit [S-364] |
| User | Requester's opaque ID (identity) | Cost per person; deletion by user. Never a name or email |
| Tags | `app:<name>`, `lane:<name>`, `trigger:<name>`; `security` when a decision was `denied` or `refused` | Filters and alerts |
| Metadata (`langfuse.trace.metadata.*`) | `run`, `work_item`, `app`, `agent`, `lane`, `harness`, `provider_plan`, `factory_commit`, `app_commit`, `origin` | Filterable; other attributes are stored but not filterable [S-363] |
| Environment | Deployment name: `production`, `pilot`, `local` | Lowercase, at most 40 characters [S-363] |
| Release | `.factory/` commit | Compare before and after a factory change |
| Observation type | `span` (step), `agent`, `generation`, `tool`; `guardrail` for a `denied` or `refused` event, `event` otherwise | [S-367] |
| Level | `WARNING` for `denied` and `refused`; `ERROR` for `tamper.signal` and `isolation.unavailable` | Alert filter |

The Collector sets these on every span. OTel Baggage is not used: it travels to third-party APIs [S-363].

## Who emits, and where the key lives
```
service ───────────────────────────────┐
sandbox harness ─ OTLP, no key ─▶ run's Envoy ─ adds run header ─▶ Collector ─▶ Langfuse (or any OTLP backend)
```
- The harness gets one OTLP endpoint: a route on its own proxy, which adds a header naming the run. The Collector overwrites identity attributes from that header and marks the span `origin: sandbox` *(spike: `include_metadata`, `from_context`)*.
- Langfuse authenticates OTLP with a long-lived project secret [S-363]. Only the Collector holds it, as an **Application**-permission key: it sends traces and reads none [S-364]. A leak writes noise into one client's project.
- Langfuse accepts malformed spans [S-363], so a compromised agent can falsify its own trace. Sandbox spans are evidence; security events never come from the sandbox (security 8).
- Transport is OTLP over HTTP; Langfuse has no gRPC [S-363].

## Masking before export
- **Default `capture: metadata`.** The Collector deletes prompts, completions, tool input and output, file content, URL paths and queries. Full capture would send source code and any echoed secret [S-366].
- **The brief is the only text.** The run span carries the approved brief, already pattern-masked by signals. Security events carry names, hosts and reason codes.
- **`capture: content`** is a deployment opt-in for the learning loop: prompts and tool output pass the same fixed patterns in the Collector. Advised only with a self-hosted backend or a signed DPA; patterns miss names (signals).
- **Fail closed.** If masking fails, the batch is dropped. Every exporter gets the same masked stream [S-364]. Langfuse's server-side masking is Enterprise-only and fails open by default [S-364]; we do not rely on it.

## Retention and GDPR deletion
Traces hold a pseudonymous requester ID and the brief, so they are personal data.

- **Retention equals the run log's** (runtime says 90 days, signals 30: follow-up). On Cloud Pro it is a project setting. Cloud Hobby and Core and self-hosted OSS have **no retention feature**: Cloud only limits viewing, OSS stores forever [S-364]. There, one scheduled job on the factory host deletes traces past the limit through the delete API *(spike: about 20 lines)*. Its full-access key stays with the job, never in the service or a sandbox.
- **Deletion on request**: by user (requester ID), session (work-item key) or trace (run ID). It is asynchronous with no confirmation, so we re-query [S-364]. The ID-to-person mapping lives only in the service; deleting that row anonymises the rest.
- **Datasets** survive trace deletion [S-364]; v1 creates none.
- **No audit log without Enterprise** [S-364]: Langfuse cannot say who read a trace. Traces hold little by default, and the run log is the audit record.
- **Cloud history** is not replicated out of region [S-365]; accepted, for the same reason.

## Alerts
Langfuse alerts are static thresholds over a window, sent to Slack, PagerDuty or a signed webhook; self-hosted needs v4 [S-367]. Three by default:

| Alert | Condition | Goes to |
|---|---|---|
| Blocked actions | Count of `WARNING` observations tagged `security` above a threshold per hour, per environment | Operator chat |
| Tamper | Any `ERROR` security observation | Operator chat, at once |
| Silence | No run traces in a working day (`NO_DATA`) | Operator chat |

- **Nothing kills automatically** (security). Alerts go to people; the service accepts no webhook from the backend.
- **Monitor the monitor.** Automations switch off after 5 failed deliveries [S-367]. The health endpoint reports failed exports; the digest warns.
- *(Spike)* If alerts cannot filter on level and tag, the service also sends a boolean score `security.blocked` with a scores-only key [S-364, S-367]: the one Langfuse-specific call.
- No anomaly detection [S-367]. An add-on pack may later sweep traces daily and report [S-034].

## Setup per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Backend | Langfuse Cloud, the client's region (EU by default) [S-365] | Langfuse Cloud Pro, same region | Self-hosted Langfuse, one per client, or the client's own OTLP backend |
| Cost and effort | Free plan; no infrastructure | Paid plan; retention is a setting | Seven containers, 4 cores and 16 GiB at least; Helm for production [S-271] |
| Retention | Scheduled delete job | Project retention | Delete job; Enterprise key only if audit logs are required [S-364] |
| Alerts | Tamper only; the rest in the weekly digest | All three, watched by us on Line A | All three, plus a second export to the client's SOC |
| Capture | `metadata` | `metadata`; `content` with a DPA | Client's choice |
| Notes | — | — | `TELEMETRY_ENABLED=false`; needs no internet access [S-365] |

**langfuse-lite** is for laptop trials and our conformance suite only: one process and one SQLite file, but beta and without authentication [S-271, S-365]. Bind it to localhost.

## Swapping the backend
Set `exporter: otlp` and change `endpoint` and `credential`. The neutral attributes still arrive; only the `langfuse.*` copies and the optional score call drop out. A second exporter (a SOC) is Collector config. `exporter: none` is allowed: the run log holds every event. Dashboards, alerts and history do not move.

## Spec delta
**Manifests: none.** The export target is deployment config (spec rule 10), like the adapter and backup target.

```yaml
telemetry:
  exporter: langfuse          # langfuse | otlp | none
  endpoint: https://cloud.langfuse.com/api/public/otel
  credential: telemetry-ingest   # a name; the value is in the service's secret store
  environment: production
  capture: metadata           # metadata | content
  retentionDays: 90
```

The service renders the Collector config from this block. Follow-ups: security ("events" are spans), runtime (one more container at every size), signals and runtime (one retention number).

## Service invariants
1. No telemetry key is ever in a sandbox. Sandbox spans leave only through the run's proxy to the Collector.
2. Run, app, requester, agent, lane, work item and environment are stamped outside the sandbox and overwrite anything a sandbox sent. Sandbox spans are marked as such.
3. Security events come from the service and the proxy only (security 8). They are written to the run log first.
4. Export never blocks, delays or fails a run. A dead backend loses telemetry, not work or audit.
5. Masking runs before every export. If it fails, the batch is dropped. By default the brief is the only free text exported.
6. One backend project and one ingest key per client; the ingest key cannot read.
7. Nothing read back from the backend widens rights or triggers an action without a person (security 2).

## Open questions for the owner
1. **Who holds the Langfuse account**: the client, or us with re-billing? (Same question as the keys in security.)
2. **Is `capture: content` part of the paid learning-loop offer**, with the DPA as its precondition?
