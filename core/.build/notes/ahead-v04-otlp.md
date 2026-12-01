# ahead-v04-otlp: `packages/telemetry-otlp` (V4-2, built ahead of v0.4 wave A)

Branch `worktree-agent-a26d2258138afe962`. Plan-v0.4 3.1 steps 3 to 7, §5, inv-29/30/31/33/37.
State: `tsc -b packages/telemetry-otlp` passes; 91 tests in 7 files green; Biome, dependency-cruiser
and the licence gate pass. Contract deltas: `core/.build/requests/ahead-v04-otlp.md`.

## Layout
- `src/proposed-contract.ts`: the §5 seam delta (`flush`, `ExportFailed`, `at`, `logId`, optional
  `runId`, `workItemKey`) plus three proposed fields (`run`, `GenAttrs.runId?`, `EventAttrs.workItemKey`).
- `src/allow-list.ts`, `src/ids.ts`: proposed for `api/src/export.ts` (`ATTRIBUTE_ALLOW_LIST`,
  `EVENT_LEVELS`, `OBSERVATION_TYPES`, `traceIdFor`, `spanIdFor`, `factoryTraceId`).
- `src/guard.ts`, `src/spans.ts`, `src/post.ts`, `src/telemetry.ts` (`OtlpTelemetry`), `src/index.ts`: the adapter (plan's file list).
- `src/config.ts`: pure parse of the four `OTEL_*` variables for `wiring.ts` (V4-9); `null` = export off.
- `src/cursor.ts`: the export cursor rules as pure logic for V4-6 (`applyTick`, `flushOutcome`, `classifyFailure`, `backoffMs`).
- `src/testing/`: the collector fake, the vendored proto text and `telemetryExportContract`; proposed to move to `seams` (request 5).

## Choices (one line each)
- Serializer: `@opentelemetry/otlp-transformer` 0.301.2 `ProtobufTraceSerializer`, no SDK tracer, no `Resource` class: spans are a plain shape cast once to the serializer's input type (derived with `Parameters<>`, so no extra declared package).
- Resource built by the adapter: `service.name` (default `asf-factory`) and `deployment.environment.name`, both through the guard. The adapter never reads `process.env`; `config.ts` keeps only those two keys from `OTEL_RESOURCE_ATTRIBUTES` and counts the rest without naming them.
- Guard: a key outside the list, a wrong type, a value failing its class, or a string `mask` would change is dropped and counted (`drops`); nothing is rewritten. Counts are by class only: a dropped key may itself be text.
- Value classes: enum, uuid, key, sha, code, name, agent, plan, model (no `/`), host (no port or path), credential names, count, int range, amount, bool. `user.id`, `actor`, `acceptor`, `operator` are UUID-only, so no login, email or forge ID passes. Code and name classes check shape only (a lowercase login is code-shaped): request 4 recommends api enumerations at wave A.
- Event extras: only telemetry's extra keys reach `factory.<k>`; any other key is counted, so an extra can never overwrite a trace-level key such as `factory.run`. An unknown event name drops the whole span.
- Every span carries the trace-level allow-list (`session.id`, `user.id`, environment, `factory.*` and `langfuse.trace.metadata.*`, `langfuse.release`) when the call carries `run`, plus `langfuse.observation.type` and `.level` always. Status is always UNSET with no message; no events, links or trace state.
- IDs: trace = run UUID hex; span = 8 bytes of SHA-256 over `run:`, `step:`, `log:<row>`, `factory:<env>:<date>`, or `anon:` (calls with no `logId`, v0.1 style). `run.end` and `generation` take `log:<row>` (generation and step share the `step.ended` row but not the prefix).
- Run-less steps, generations and events go on the day's `factory` trace under its root, never under a step span (which may sit on another day's trace); `factory.step` links them. The root is zero-length at 00:00 UTC, so every batch re-sends the identical span.
- Buffer: the five calls only build and buffer (no I/O); `flush` empties the buffer whatever happens (the tick rebuilds from the log on retry), deduplicates by span ID, adds the roots. Cap 5,000 spans; overflow counts as `rejected`.
- POST: `fetch`, `redirect: 'manual'`, 10 s abort covering the body, `https` unless loopback (`localhost`, `127/8`, `[::1]`), no user info in the URL, reserved headers (`content-type`, `baggage`, `traceparent`, …) refused. Errors name statuses and header names, never values, the URL or the response.
- Response: only `partial_success.rejected_spans` is read (protobuf, or JSON by content type), capped at 64 KiB; anything unreadable counts 0 rejected. A 3xx is a failure with its status, never followed.
- Cursor (*ours* where the plan is silent): 3xx retries like 5xx (nothing moves; the backlog shows it). A loss streak (permanent 4xx, or partial-success rejects under status 200) writes one row at its start and one at its end with the rows lost since, so loss rows sum to every lost row. A retry streak ends silently. Unknown errors from `flush` count as `network`.

## Collector fake: sources (public docs, from memory; no network used)
- OTLP/HTTP: opentelemetry.io/docs/specs/otlp (POST `<base>/v1/traces`, `application/x-protobuf`, partial success, retryable 429/502/503/504).
- Proto text: github.com/open-telemetry/opentelemetry-proto v1.5.0 (common, resource, trace, collector/trace), hand-copied, comments removed.
- Langfuse OTel: langfuse.com/docs/opentelemetry (endpoint `/api/public/otel`, Basic auth, `x-langfuse-ingestion-version: 4`, `langfuse.*` attribute mapping).
- `protobufjs` decodes from that text, so the decoder is independent of the encoder under test. Replies: ok, partial, status, redirect, hang, instructions (a JSON body plus a `location` header).

## Tests worth knowing
- A mutation check (guard bypassed) fails the guard, contract, canary and trace tests.
- The canary test sets `OTEL_RESOURCE_ATTRIBUTES` with `host.name` before construction and checks the raw body for it, `os.hostname()`, the text canaries and the owner login.
