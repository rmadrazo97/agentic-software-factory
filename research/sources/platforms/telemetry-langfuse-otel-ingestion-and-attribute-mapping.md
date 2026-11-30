# Langfuse OpenTelemetry (OTEL) for LLM Observability: OTLP endpoint, authentication, attribute mapping (GenAI semantic conventions to traces, sessions, users, tags, metadata, environments) + Environments page

> **Source record**
> - **ID:** S-363
> - **Author / org:** Langfuse documentation (Langfuse GmbH, part of ClickHouse, Inc.)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents; current as retrieved (pages describe Langfuse v4 and the `x-langfuse-ingestion-version: 4` header)
> - **URL:** https://langfuse.com/integrations/native/opentelemetry (also served at https://langfuse.com/docs/opentelemetry/get-started) ; https://langfuse.com/docs/observability/features/environments (both read as Markdown by appending `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ both pages read in full (the instrumentation-library comparison table was skimmed; the linked FAQ pages on existing OTel setups and on logs/metrics/span links were not read)
> - **Cited in:** —
> - **Agenda:** Q28, D6
> - **Content policy:** notes plus short quotes (docs are copyrighted)

## Summary
Langfuse is a standard OTLP/HTTP traces backend: any OpenTelemetry SDK or Collector can export to `/api/public/otel` with HTTP Basic auth built from a project's public and secret key. It accepts JSON and protobuf over HTTP, not gRPC, and only traces (no OTel logs or metrics are covered on this page). On ingest, Langfuse maps spans onto its own data model: `langfuse.*` attributes take precedence, then OpenTelemetry GenAI semantic conventions (`gen_ai.*`), then OpenInference and MLflow attributes. User, session, tags, release, version and filterable metadata are trace-level fields that should be **propagated to every span** (OTel Baggage or the SDK helper), while unmapped attributes land in a non-filterable `metadata.attributes` catch-all. This is the contract the factory's emitter has to meet if Langfuse is the default backend.

## Detailed notes

### Endpoint and authentication
- Base path `/api/public/otel`; signal-specific traces path `/api/public/otel/v1/traces`. Cloud hosts per region: EU `cloud.langfuse.com`, US `us.cloud.langfuse.com`, Japan `jp.cloud.langfuse.com`, HIPAA `hipaa.cloud.langfuse.com`; self-hosted `http://localhost:3000/api/public/otel` from server v3.22.0.
- Auth: HTTP Basic, the base64 of `pk-lf-…:sk-lf-…`, set through `OTEL_EXPORTER_OTLP_HEADERS`.
- In v4, send the header `x-langfuse-ingestion-version: 4` so data appears in real time; without it directly ingested OTel data can be delayed by up to 10 minutes.
- Transports: OTLP over HTTP with JSON or protobuf. gRPC is not supported.
- OTLP replaces the deprecated `POST /api/public/ingestion` API.

### Ingestion paths
- Langfuse's own Python and JS/TS SDKs are a thin layer on the official OTel client. By default they export only LLM-relevant spans (Langfuse SDK spans, spans with `gen_ai.*` attributes, known LLM instrumentors); a custom filter can export everything.
- Any OTel SDK can export directly (extends language support beyond Python/JS).
- Third-party GenAI instrumentation libraries: OpenLIT, OpenLLMetry, Arize OpenInference, MLflow; framework integrations powered by OTel include smolagents, CrewAI, AutoGen, Semantic Kernel, Pydantic AI, Spring AI, Strands, LlamaIndex.
- **OpenTelemetry Collector**: a sample pipeline uses an `otlphttp/langfuse` exporter with the Basic header and the v4 header, plus `memory_limiter` and `batch` processors. The Collector's `filterprocessor` can forward only some spans (example: only spans whose `gen_ai.system` is `openai`); the page warns this can produce incomplete traces and that a root span must reach Langfuse for the trace to be created.

### Propagating trace attributes to all spans
- Trace-level attributes that must be on every span for reliable filtering and aggregation: `userId` (`langfuse.user.id` or `user.id`), `sessionId` (`langfuse.session.id`, `session.id` or `gen_ai.conversation.id`), metadata (`langfuse.trace.metadata.*`), `version` (`langfuse.version`), `release` (`langfuse.release`), `tags` (`langfuse.trace.tags`), trace name (`langfuse.trace.name`).
- Recommended mechanism: OpenTelemetry Baggage plus a `BaggageSpanProcessor`. Security note on the page: baggage is propagated across service boundaries and to third-party APIs, so it must not carry secrets or personal data.
- Alternative: SDK helpers `propagate_attributes()` (Python) / `propagateAttributes()` (TS).

### Attribute mapping
- Precedence: `langfuse.*` attributes always win over generic OTel conventions. Langfuse "aims to be compliant" with the OTel GenAI semantic conventions (agent spans) and maps popular ecosystem attributes because those conventions are still evolving.
- Metadata handling: `langfuse.trace.metadata.<key>` or `langfuse.observation.metadata.<key>` become first-level, filterable metadata keys; any other span attribute goes to `metadata.attributes.*` and resource attributes to `metadata.resourceAttributes.*`, which are **not filterable**.
- Attribute keys with path segments `__proto__`, `constructor` or `prototype` are silently dropped (prototype-pollution defence).
- **Trace-level fields**: name (`langfuse.trace.name` or root span name), userId, sessionId (first listed wins), release, `public` (`langfuse.trace.public`, makes a trace shareable by URL), tags (`langfuse.trace.tags`, string array), metadata, deprecated trace input/output (v4 uses the root observation's), version, environment.
- **Observation-level fields**:
  - `type` via `langfuse.observation.type`: `span`, `generation`, `event`, `embedding`, `agent`, `tool`, `chain`, `retriever`, `guardrail`, `evaluator`; unknown values fall through to other conventions (e.g. `gen_ai.operation.name`), then a model attribute (→ `generation`), then `span`.
  - `level` (`DEBUG`, `DEFAULT`, `WARNING`, `ERROR`) via `langfuse.observation.level` or inferred from span status code; `statusMessage` from `langfuse.observation.status_message` or span status message.
  - input/output: `langfuse.observation.input/output`, `gen_ai.prompt` / `gen_ai.completion`, OpenInference `input.value` / `output.value`, MLflow span inputs/outputs, and for GenAI tool spans `gen_ai.tool.call.arguments` / `gen_ai.tool.call.result`.
  - model: `langfuse.observation.model.name`, `gen_ai.request.model`, `gen_ai.response.model`, `llm.model_name`, `model`; parameters from `gen_ai.request.*`; usage from `gen_ai.usage.*` or `llm.token_count.*`; cost from `gen_ai.usage.cost`; prompt link via `langfuse.prompt.name/version`.
  - environment: `langfuse.environment`, `deployment.environment`, `deployment.environment.name`.
- Ingestion transformations: incomplete or non-standard spans are accepted and rewritten rather than rejected; missing timestamps are filled (zero duration or ingest time).

### Environments (separate page)
- `environment` exists on traces, observations, scores and sessions; it is created on first ingest, persistent, and cannot be deleted or renamed in the UI. Default value `default`.
- Set it with `LANGFUSE_TRACING_ENVIRONMENT`, the SDK init parameter, per-request with `propagate_attributes(environment=…)` (optionally as baggage), or in pure OTel through `OTEL_RESOURCE_ATTRIBUTES="langfuse.environment=staging"` or per-span attributes.
- Naming rule: regex `^(?!langfuse)[a-z0-9-_]+$`, at most 40 characters.

## Key quotes
1. "Langfuse uses Basic Auth to authenticate requests." (OpenTelemetry endpoint)
2. "`gRPC` is not supported yet." (OpenTelemetry endpoint)
3. "These specific attributes always take precedence over the generic OpenTelemetry conventions" (Attribute Mapping, on `langfuse.*`)
4. "**Do not include sensitive information** (passwords, API keys, personal data, etc.) in baggage" (Propagating Trace Attributes)
5. "Langfuse accepts incomplete or non-standard OTLP spans instead of rejecting them." (Ingestion transformations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| D6 (STATUS): emit OpenTelemetry, Langfuse is the default backend, a client may point the export at its own backend | Langfuse is a plain OTLP/HTTP traces receiver with Basic auth; any OTel SDK or Collector can export to it, so swapping the backend is an endpoint and header change. Caveat: filterable fields need `langfuse.*` or specific OTel attributes, which other backends ignore | ✅ confirmed, with the attribute caveat |
| S-271: langfuse-lite supports OpenTelemetry ingestion | The same OTLP path (`/api/public/otel/v1/traces`) is used | ✅ consistent |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Langfuse authenticates OTLP with a long-lived project secret in an HTTP header. Under F-013 (no credentials in the sandbox) the sandbox should not hold `sk-lf-…`: export plain OTLP from the sandbox to a **Collector or the per-sandbox egress proxy**, which adds the `Authorization` and `x-langfuse-ingestion-version: 4` headers outside the sandbox. The Collector is also where filtering and redaction processors run (see S-364). Ingest is deliberately permissive (it accepts and rewrites malformed spans), so a compromised agent can write misleading spans into its own trace; trace content from inside a sandbox is evidence, not truth.
- **(b) Limiting blast radius.** Use one Langfuse **project per client** (and per trust zone if needed), since API keys are bound to one project; tag every span with `environment`, `session.id` (= factory run), `user.id` (= the human or agent identity on whose behalf it ran) and `langfuse.trace.tags`. Never put secrets or personal data in OTel Baggage: it travels to downstream services, including third-party APIs an agent calls.
- **(c) Keeping it light.** The emitter contract is small: standard OTel GenAI attributes plus a handful of `langfuse.*` keys (`langfuse.observation.type`, `langfuse.observation.level`, `langfuse.trace.tags`, `langfuse.trace.metadata.*`). Anything else is still stored but not filterable. One `OTEL_EXPORTER_OTLP_ENDPOINT` plus headers lets a client switch to Cloud EU, self-host or its own backend without code changes.
