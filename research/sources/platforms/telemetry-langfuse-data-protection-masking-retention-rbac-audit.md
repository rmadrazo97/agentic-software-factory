# Langfuse data protection: Masking (client-side), Data Masking (server-side ingestion masking, EE), Data Retention, Data Deletion, Access Control (RBAC) and API key permissions, Audit Logs (incl. read-access logging), Managing Personal Data / GDPR, and the MIT vs `ee/` licence split in the repo

> **Source record**
> - **ID:** S-364
> - **Author / org:** Langfuse documentation and the langfuse/langfuse repository (ClickHouse, Inc.)
> - **Type:** platform/repository: product documentation + repository licence files (folder: `platforms/`)
> - **Date:** living documents; current as retrieved. Repository read at commit `17daefcb` (2026-11-29)
> - **URL:** https://langfuse.com/docs/observability/features/masking ; https://langfuse.com/self-hosting/security/data-masking ; https://langfuse.com/docs/administration/data-retention ; https://langfuse.com/docs/administration/data-deletion ; https://langfuse.com/docs/administration/rbac ; https://langfuse.com/docs/administration/audit-logs ; https://langfuse.com/security/manage-personal-data ; https://langfuse.com/security/gdpr ; https://langfuse.com/self-hosting/license-key (all read as Markdown by appending `.md`) ; https://github.com/langfuse/langfuse/blob/main/LICENSE and `ee/LICENSE` (blobless shallow clone, file listing of `ee` directories)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ all pages read (the RBAC page's per-role scope tables are rendered by a component and were not visible in the Markdown; the audit-log page was read through the read-access coverage section). The `ee/LICENSE` was read through its opening sections only
> - **Cited in:** —
> - **Agenda:** Q28, D6
> - **Content policy:** notes plus short quotes (docs are copyrighted; repository code outside the `ee` directories is MIT)

## Summary
Langfuse offers two masking layers: **client-side masking** in the SDK or an OpenTelemetry Collector (free, data never leaves the app unmasked) and **server-side ingestion masking**, an HTTP callback that sees every OTLP batch before it is written to ClickHouse (Enterprise licence, fail-open by default). Retention is per project with a 3-day minimum and is not available on the free self-hosted edition: self-hosted OSS keeps trace data forever unless deleted. GDPR-style deletion is by trace, batch, filter query, session (via an API recipe), project or organisation; it is asynchronous (usually within 15 minutes on Cloud) with no confirmation. RBAC has organisation and project roles plus **narrow API-key permission sets** (e.g. an "Application" key that can only send traces and fetch prompts), which are available in every edition; project-level user roles, retention, server-side masking and audit logs (including logging who *read* which trace) are Enterprise features. The repo is open core: everything outside four `ee` directories is MIT.

## Detailed notes

### Client-side masking (all editions)
- Python SDK: `mask_otel_spans` (recommended) runs at export time on each OTel export batch, after span filtering and media handling, and returns sparse patches (delete attributes, then set attributes). It covers Langfuse SDK spans **and** third-party instrumentation spans exported by that client. Legacy `mask` only sees data set through Langfuse SDK APIs.
- Failure behaviour: if `mask_otel_spans` raises or returns an invalid result, the **whole export batch is dropped**; an invalid per-span patch drops only that span. The hook is synchronous on the batch processor thread; keep it fast and deterministic.
- Masking only applies to what this Langfuse client exports; a second OTel exporter gets an unmasked copy.
- JS/TS: a `mask` function on `LangfuseSpanProcessor` applied to input, output and metadata of every observation.
- Pure OpenTelemetry: either avoid recording sensitive attributes or transform them before export in the app, or route traces through an **OTel Collector** and use its attributes/redaction/transform processors centrally. Collector-side masking happens after data leaves the application, so the Collector must sit inside the right trust boundary.

### Server-side ingestion masking (self-hosted, Enterprise licence)
- Worker env `LANGFUSE_INGESTION_MASKING_CALLBACK_URL` enables an HTTP POST of each OTel trace object (OTLP JSON) to a customer service, which must return the same shape with values masked. Headers `X-Langfuse-Org-Id` and `X-Langfuse-Project-Id` allow per-project rules; selected ingestion headers can be forwarded.
- Defaults: 500 ms timeout, 1 retry, **fail open** (`LANGFUSE_INGESTION_MASKING_CALLBACK_FAIL_CLOSED=false`: unmasked data is stored if the callback fails). Fail-closed drops the event.
- Only applies to the OTLP endpoint, not the legacy ingestion API. Events sit in blob storage before masking, so raw data exists briefly in S3.
- The page calls it a "centralized safety net, not a replacement for client-side masking".

### Data retention
- Availability: Cloud Pro and Enterprise; self-hosted Enterprise Edition only (not Hobby/Core, not OSS).
- Per-project setting in days, minimum 3; no org-level policy (set it per project, or through the Organization Management API; `LANGFUSE_INIT_PROJECT_RETENTION` for the bootstrap project).
- Without a policy, self-hosted data is stored indefinitely. Cloud plans have a data *access* window (Hobby 30 days, Core 90 days, Pro/Enterprise 3 years) that limits viewing but does not delete.
- Deletes traces, observations, scores and media; **does not** delete audit logs or dataset items (a trace copied into a dataset survives as a dataset item). Self-hosted cleanup runs daily; needs `s3:DeleteObject`, and versioned buckets need lifecycle rules for old versions.

### Data deletion (GDPR requests)
- Single trace (UI or `DELETE /api/public/traces/{traceId}`), batch (`DELETE /api/public/traces` with up to 1,000 IDs), all traces matching a UI filter (e.g. a `userId`), a session's traces through a documented API recipe (Langfuse v4+), a project, an organisation, a user account.
- Deleting traces removes related observations and scores in all stores, but **not** personal data copied into datasets or other objects.
- Trace deletion is rate-limited and asynchronous: "usually" within 15 minutes; no confirmation, re-query to verify. Project deletion immediately revokes the project's API keys; large projects can take days.
- "Managing Personal Data" page: the customer decides which personal data to send; tools are masking, deletion (add `userId` to traces to make deletion efficient) and retention. DSARs about Langfuse's own processing go to a ClickHouse privacy address.

### Access control (RBAC) and API keys
- Model: users → organisations → projects; roles Owner, Admin, Member, Viewer, None, plus an org-only "AI Gateway" role. API keys belong to a project and are not tied to a user.
- Deleting traces needs project Admin (`traces:delete`); exporting data needs Member; creating API keys needs Admin.
- **Project-level roles** (override the org role per project): Cloud Pro with Teams add-on, Enterprise; self-hosted Enterprise only.
- **Project API key permissions** (all editions, including OSS self-hosted): Full access (default), Developer (debug traces, datasets, experiments; "local or cloud coding harnesses"), Viewer (read-only), **Application** (send traces and fetch prompts and skills: "deployed applications traced via the SDKs or OpenTelemetry"), Scores ingestion (submit scores only). Permissions cannot be changed after creation.
- Secret keys are shown once and stored as a one-way hash; rotation = create new key, delete old; optional expiry date and a "Last used" column.

### Audit logs (Enterprise)
- Cloud Enterprise or self-hosted Enterprise Edition. Records who (user or API key), what, when, where, and full before/after JSON state for changes to ~30 resource types (API keys, memberships, prompts, datasets, traces, exports, integrations, etc.). Viewable by users with `auditLogs:read`; exportable from the UI.
- **Read-access logging** (off by default; always on in the HIPAA region): records list/read/download/export of traces, observations, scores, sessions and experiments in the UI, selected public API v2/v3 routes and the MCP server. The access event is written before data is returned, and the read fails if the write fails. Self-hosted instance control `LANGFUSE_AUDIT_LOG_ACCESS_EVENTS=org|enforced|disabled` (v4.82.0+, needs EE key). Not covered: aggregates/metrics, prompts, datasets, media, scheduled blob exports, other API routes, anonymous viewers of public traces.
- Audit log retention is not configurable and project retention does not apply; export them yourself if a compliance programme needs a fixed period.

### Licence split (repository and license-key page)
- Root `LICENSE`: content under `ee/`, `web/src/ee/`, `worker/src/ee/` and `packages/shared/src/server/ee/` is under `ee/LICENSE`; everything else is "MIT Expat". Copyright ClickHouse, Inc.
- `ee/LICENSE` states Langfuse is open core: the MIT core "can be used and run without infringing" the enterprise licence; EE code may be modified and patched but only used with a valid Enterprise licence.
- Directories found under `ee` at commit `17daefcb`: ingestion masking, data retention jobs, FIPS mode, access audit log and audit-log viewer, admin API, SSO settings and multi-tenant SSO, UI customisation, external media storage, storage and Bedrock IAM-role auth, public sharing, verified domains, support access, plus Cloud billing/metering jobs.
- License-key page: Enterprise and Government keys unlock project-level roles, protected prompt labels, retention, server-side masking, audit logs (incl. read access), UI customisation, org creation restrictions, Organization Management API/SCIM, Instance Management API, external media storage and IAM-role auth. Government adds FIPS mode and sends no telemetry.

## Key quotes
1. "Server-side masking is a centralized safety net, not a replacement for client-side masking when sensitive data must never leave the application boundary." (Data Masking, self-hosted)
2. "On self-hosted instances, data is stored indefinitely by default." (Data Retention)
3. "There is no deletion confirmation or notification; to verify that your data got deleted, query it again." (Data Deletion, Limitations)
4. "API keys are not tied to a user." (RBAC)
5. "If that write fails, the read fails with an error, so no data is returned without a record." (Audit Logs, read access)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-271: Enterprise keys add project-level roles, retention policies, server-side masking, audit logs | Confirmed, and adds read-access audit logging and per-key permission sets (the latter are free in all editions) | ✅ confirmed, extended |
| S-271: code under `ee/` directories is under a separate licence, the rest MIT | There are four `ee` directory roots, not one; listed in the root LICENSE | ⚠️ more precise |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Traces of coding agents contain prompts, file contents and tool output, so they are a secondary leak path for client code and secrets. Mask **before data leaves the trust boundary**: in the factory's own exporter (Python `mask_otel_spans` or equivalent) or in an OTel Collector placed in the factory service, not in the sandbox. Note that Langfuse's own failure modes differ: the SDK hook fails closed (drops the batch), the server callback fails open by default. If a client buys EE, set `…FAIL_CLOSED=true`. Give each sandbox or service only an **Application**-permission key (send traces, fetch prompts), never Full access; the trace reader for the "agent improver" loop (S-034) gets a **Viewer** key.
- **(b) Limiting blast radius.** A leaked Application key can only write noise into one project; a leaked Full-access key can read every trace of that client. Separate projects per client and per environment, short key expiry, and deletion by `userId`/session make a breach or GDPR request bounded. Read-access audit logging (EE) is the only way to answer "who read the traces after the incident"; without EE there is no audit trail inside Langfuse at all.
- **(c) Keeping it light for solo and SMB clients.** OSS self-hosted has no retention policy, no audit log and no project-level user roles, so a small self-hosted install must schedule deletion itself (a cron calling `DELETE /api/public/traces` by age) or accept indefinite storage. For a solo or SMB client the lighter route is Langfuse Cloud EU (retention on Pro, deletion APIs, SOC 2/ISO 27001) plus client-side masking in the factory exporter; EE self-hosting only for clients whose compliance requires audit logs on-prem.
