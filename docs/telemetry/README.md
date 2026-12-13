# Telemetry

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q28, D6 (S-363 to S-367, with S-271, S-034). Builds on [security](../security/README.md), [identity](../identity/README.md), [runtime](../runtime/README.md), [signals](../signals/README.md), the [factory-as-code spec](../factory-as-code/README.md), [decision 13](../decisions/README.md) and ADR-0002. *(spike)* marks behaviour with no source record yet.

## Summary
The service emits **plain OpenTelemetry traces** over OTLP/HTTP, straight to the backend; **Langfuse is the default** (decision 13). One run is one trace: the run, its steps, every model call and every security event. **The sandbox emits nothing and holds no key.** Model calls are recorded by the run's proxy, so Langfuse's cost and token views work for every harness. Spans carry fixed fields only: no brief, prompt or code leaves. Telemetry is not the audit record (the run log is), not enforcement [S-366, S-367] and not the pager: the service pages people itself. New surface: no component, no manifest field, standard `OTEL_*` variables, five invariants.

## Service vs skill
**The service** builds and exports every span and pages people. **Skills** decide nothing, and no run reads traces: they are never read back (decision 26); people read them in the backend. **People** own the Langfuse organisation and answer deletion requests.

## What is traced
| Level | Content | Source | Trust |
|---|---|---|---|
| Run | Lane, agent, app, trigger; outcome on a closing `run.end` span | Service | Truth |
| Step | One sandbox lifetime: duration, exit status, commits exported | Service | Truth |
| | Cost and turns from the harness result, as numbers | Harness result | Evidence |
| Model call | Model, input, output, cache-read and cache-write tokens ([cost](../cost/README.md)), duration, HTTP status (`gen_ai.*`) | The run's proxy log | Truth |
| Security event | The 15 events of [security](../security/README.md) | Service; proxy events from the proxy log | Truth |

- **Model calls.** The run's Envoy already ends TLS on the model route to inject the key (identity). It also logs each call's model and token usage, and the service turns each line into a `generation` under the step *(spike 1: reading `usage` from a streamed response with Envoy's Lua filter or `ext_proc`)*. Langfuse prices known models from model and tokens *(spike 4)*. **If spike 1 fails:** one `generation` per model and step from the harness result, numbers only, marked evidence.
- **No tool-call or prompt view in v1.** Harness spans need a route out of the sandbox, a Collector and a second pipeline: a later add-on. Transcript hooks are never used: they put a key where the agent runs and fail open [S-366].
- **Root span.** A zero-length `run` span is sent at start, so a waiting run is visible; `run.end` carries the outcome, because an ended span cannot change *(spike 2: rendering)*.
- **Events without a run** go on one `factory` trace per day.

## Attribute allow-list and Langfuse mapping
The service sets these on **every** span, as Langfuse's filters need [S-363]. No OTel Baggage: it travels to third-party APIs [S-363]. Nothing outside this table and the event table is exported.

| Neutral attribute | Langfuse field | Value |
|---|---|---|
| Trace ID | Trace | Derived by the service from the run ID |
| Root span name | Trace name | `<lane>/<agent>` |
| `session.id` | Session | Work-item key |
| `user.id` | User | Requester's opaque ID; never a name or email |
| `deployment.environment.name` | Environment | `production`, `pilot`, `local`: lowercase, at most 40 characters [S-363] |
| `factory.run`, `.app`, `.agent`, `.lane`, `.trigger`, `.work_item`, `.harness`, `.provider_plan`, `.app_commit` | `langfuse.trace.metadata.*` | Names, keys and commits |
| `factory.factory_commit` | `langfuse.release` | `.factory/` commit |
| `factory.event`, `.decision`, `.reason` and the event's extras | `langfuse.observation.metadata.*` | Fixed codes, registered names, hosts, counts |
| — | `langfuse.observation.type` | `span` (run, step), `generation`, `guardrail` (`denied`, `refused`), `event` (other events) [S-367] |
| — | `langfuse.observation.level` | Always set, never inferred: `WARNING` for `denied` and `refused`, `ERROR` for the three paged cases, else `DEFAULT` |

The `langfuse.*` aliases are always written: no switch. Another backend stores them as ordinary attributes. `langfuse.trace.public` is never set.

## Security events
Each event is a zero-length span named after the event, with security's minimum attributes; a field an event lacks (no run, no requester) is omitted, never invented. **Parent:** the running step, else the run's root, else the day's `factory` trace.

| Event | Parent | Type · level | Extra attributes |
|---|---|---|---|
| `credential.issued` | Step | event · default | `name`, `class`, `expiry` |
| `credential.injected` | Step; one span per step, name and host | event · default | `name`, `host`, `method`, `count` |
| `credential.header_stripped` | Step; one per step and host | guardrail · warning | `host`, `count` |
| `egress.denied` | Step; one per step, host and port | guardrail · warning | `host`, `port`, `internal`, `count` |
| `isolation.unavailable` | Run | guardrail · **error** | `requested`, `available` |
| `gate.refused` | Run, else `factory` | guardrail · warning | `gate` |
| `brief.accepted` | Run | event · default | `acceptor` (ID), `credentials_shown` (names) |
| `publish.refused` | Run | guardrail · warning | `check` |
| `merge.decision` | Run | event, or guardrail · warning when declined | `tier`, `checks`, `never_auto_merge` |
| `raise.cap_hit` | Step | guardrail · warning | `cap` |
| `tool.hash_mismatch` | Step, else `factory` | guardrail · warning | `tool` |
| `tamper.signal` | Run for `proxy_stopped` and `orphan`; `factory` for `webhook_signature` | guardrail · **error**; warning for `webhook_signature` | `signal` |
| `kill_switch` | Run, else `factory` | event · default | `scope`, `actor` (ID) |
| `operator.access` | `factory` | event · default | `operator` (ID), `expiry` |
| `patch.stale` | `factory` | event · default | `component`, `age_days` |

Counted spans keep volume down; the run log holds each occurrence.

## Export and failure
- **One emitter, direct.** OTLP/HTTP with protobuf; Langfuse has no gRPC [S-363]. Headers: `Authorization: Basic` (public and secret key) and `x-langfuse-ingestion-version: 4`, without which data lags up to 10 minutes [S-363].
- **Two queues.** Run, step and security-event spans are exported **from run-log rows** with a cursor and retry, so an outage is refilled, up to retention *(spike 5: backdated spans)*. Model calls sit in a bounded memory queue: they are dropped oldest first, those gaps are permanent, and they cannot crowd out an event.
- **Export never touches a run.** The health endpoint and the digest show the export backlog.

## Keys and access
- **The client owns the Langfuse organisation**: one organisation and one project per client, never one of ours holding several. Our people are invited by name as Viewers; the organisation's member list is the record of each grant ([operator model](../operator-model/README.md)). Langfuse logs trace reads only on Enterprise [S-364]: one more reason traces hold no text.
- **The ingest key** is an **Application** key: it sends and cannot read [S-364]. It lives only in the service's secret store, never as a run credential, and is rotated yearly and after a factory-level kill.
- **If it leaks**, an attacker forges spans, security events included, and burns quota. Bounds: the run log is the record, pages do not come from Langfuse, and trace readers treat traces as data (security 2).

## Retention and deletion
- **Run log, two numbers** (our defaults, [decision 27](../decisions/README.md)). **Text** (briefs, masked triage input, masked questions) expires after **30 days**; [runtime](../runtime/README.md) and [signals](../signals/README.md) state the same 30. Of the brief of an accepted undo, what it takes back stays (request keys, commits and a date, no text), so the factory can still say that a change was taken back. **Run and security-event rows** hold only the fixed fields of the allow-list and are kept **12 months**: the run log is the audit record, and incidents are found late.
- **Traces follow the backend.** Cloud Pro and Enterprise: a 30-day project retention setting. **Hobby, Core and self-hosted OSS have no retention feature** [S-364], so traces stay until the client deletes them. We add no delete job and no full-access key: what stays is opaque IDs, names and counts.
- **Deletion on request:** the client's project Admin deletes by user ID in Langfuse and re-queries, because deletion is asynchronous [S-364]. The service then drops its ID-to-person row, which anonymises the rest, audit rows included. No datasets are created: they survive trace deletion [S-364]. Offboarding deletes the project.

## Alerts
- **The service pages** operator chat for the three `ERROR` cases: proxy stopped outside the service, orphan reaped, `isolation.unavailable`. No backend, quota or automation is involved.
- **A fourth page, not an error:** a `private` raise from an `alert`-triggered run, once per key, naming the app's code owners, with fixed fields and links only ([security](../security/README.md), Proactive defence). The rule is generic: no pack path enters the service. It stops nothing and has no acknowledgement.
- **The rest is counted in the digest** (security): denied egress is normal agent behaviour and bad webhook signatures are internet noise. In a week with alerts the digest adds one line: alerts, judged benign, raised, capped.
- **One Langfuse alert, from Startup up:** count of `WARNING` observations per day and environment, with the threshold set after two weeks of baseline [S-367] *(spike 3: level as a filter; if not, the digest count stands alone)*. The service accepts no webhook from the backend.

## Configuration
Deployment config only (spec rule 10): the standard variables, no new block.

```
OTEL_EXPORTER_OTLP_ENDPOINT=https://cloud.langfuse.com/api/public/otel
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=<secret store: Authorization=Basic …,x-langfuse-ingestion-version=4>
OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production
```

**Swapping the backend** is the endpoint and the headers. Neutral attributes arrive; dashboards, the alert and history do not move. A client wanting two destinations points the endpoint at its own Collector. No endpoint means no export, which is valid: the run log holds every event and the service still pages.

## Service invariants
1. The sandbox holds no telemetry key and emits no telemetry. A value a sandbox reported is exported only as a number.
2. The service exports only the fixed attributes above. Never brief, prompt, completion, tool input or output, file content, URL path, name or email.
3. Security events are written to the run log first and exported from it. Export never blocks, delays or fails a run.
4. Pages come from the service. Nothing read from the backend widens rights or starts an action (security 2).
5. One backend organisation, project and send-only key per client. The key lives only in the service's secret store.

Who may emit events is security 8.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Backend | Langfuse Cloud Hobby, the client's region (EU by default; fixed at sign-up [S-365]) | Langfuse Cloud Pro, same region | Self-hosted Langfuse on the client's cluster, or the client's own OTLP backend |
| Effort | No infrastructure | A paid plan | Seven containers, 4 cores and 16 GiB at least [S-271]; OSS with `TELEMETRY_ENABLED=false` [S-365] |
| Retention | 30-day view; no text stored | 30-day project setting | Client policy; scheduled delete by API as a runbook note |
| Paging | Service to chat | Service to chat | Service to the client's on-call |
| Langfuse alert | None; weekly digest | Blocked actions, after baseline | Client's choice |
| Our access | None standing | Named Viewers on Line A | Client's SSO |

**langfuse-lite** is for laptop trials and our conformance suite only: one process, one SQLite file, beta, no authentication [S-271, S-365]. Bind it to localhost with `DO_NOT_TRACK=1`. It cannot test key scopes or alerts.

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Collector | B vs v0 | Cut; the service exports directly | Its three jobs existed only for sandbox spans |
| Per-model-call cost and tokens | B, owner | Kept, from the proxy log; harness-result fallback | The reason to use Langfuse; outside the sandbox; one path for four harnesses |
| Sandbox OTLP route, harness and tool spans | A, B, C | Cut from v1 | An exfiltration channel (C B1); a route, a container and two spikes |
| Allow-list or deny-list | A, C | Allow-list: the service builds every attribute | Nothing to mask, so nothing to miss |
| Brief exported; `capture: content` | A, B, C | Never; the option is cut | Personal data at a third party with no DPA; the run ID links to the run log |
| Forged `langfuse.*` keys and trace IDs | A | Closed: the sandbox sends nothing; IDs and levels are set by the service | No stamping step to get wrong |
| Sandbox input silences events | C | Events replay from the run log; model calls on their own queue; the service pages | Thinner than two Collector pipelines |
| Events "under their step" | A | Step, else run, else daily trace; missing fields omitted | Many events have no step or no run |
| `credential.injected` per request | A | One counted span per step, name and host | Volume |
| Root span cannot carry outcome | A | `run.end` span | Ended spans are immutable |
| Ingestion header missing | A | Required header | Ten-minute lag otherwise |
| Tags, inferred levels, `security.blocked` score | A, B | No tags; level always set; no score | Metadata filters; one fewer Langfuse-specific call |
| Retention 90 or 30; delete job | A, B, C | 30 days; no job, no full-access key | The run log holds briefs; traces hold no text |
| Who holds the organisation | C | The client; we are named Viewers | One phished operator must not read every client |
| Ingest-key leak | C | Send-only, expiry, rotation; readers treat traces as data | "Noise" understated it |
| Three alerts, pages "at once" | A, B, C | Three service pages; one Langfuse alert from Startup | Fatigue, quotas of 2 alerts, disabled automations [S-367] |
| Urgency of a script alert | Security amendment, 2026-11-30 | A fourth service page: a private raise from an `alert`-triggered run; one digest line | About 17 hours of exposure [S-512]; thin vs safe: safe wins |
| Config block; `exporter` switch or list | B, C | Standard `OTEL_*`; aliases always on; fan-out is the client's Collector | No new block or switch |
| SMB Enterprise key with telemetry off | A | OSS only | The two cannot combine [S-365] |
| Seven invariants | B | Five | Three restated security |

## Follow-ups
Security: minimum attributes hold "where they exist" (done). Consulting kit: the compliance sheet names Langfuse's region and US parent, ClickHouse, Inc. [S-364]. Spikes 1 to 5 run before build.

## Open questions for the owner
None new. Who pays for the Langfuse plan follows security's question 1; either way the organisation is the client's.
