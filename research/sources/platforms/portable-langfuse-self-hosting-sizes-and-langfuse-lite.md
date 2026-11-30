# Langfuse self-hosting: deployment options and architecture, Docker Compose sizes, Kubernetes (Helm), minimum infrastructure and scaling, upgrade policy, license keys, and langfuse-lite (one process, one SQLite file, for coding-agent sandboxes)

> **Source record**
> - **ID:** S-271
> - **Author / org:** Langfuse documentation
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents labelled "Version: v4"; current as retrieved
> - **URL:** https://langfuse.com/self-hosting ; https://langfuse.com/self-hosting/deployment/docker-compose ; https://langfuse.com/self-hosting/deployment/kubernetes-helm ; https://langfuse.com/self-hosting/configuration/scaling ; https://langfuse.com/self-hosting/upgrade ; https://langfuse.com/self-hosting/license-key ; https://langfuse.com/docs/langfuse-lite (all read as Markdown by appending `.md`); https://github.com/langfuse/langfuse/blob/main/LICENSE
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the seven pages were read (Helm page up to the install step; scaling page through the ClickHouse section); LICENSE header read. Not read: the per-cloud Terraform guides, the versioning policy page, the self-hosted pricing page
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (docs are copyrighted; the code outside `ee/` directories is MIT)

## Summary
Langfuse is a useful reference for **how one open-source product spans laptop to enterprise**: the same codebase runs as Langfuse Cloud, as seven containers in Docker Compose on one VM (explicitly "local use and a single test VM", no HA or backups), and as a Helm chart or per-cloud Terraform module for production. Its production architecture is heavier than ours will be (web, worker, Postgres, ClickHouse, Redis/Valkey, S3-compatible blob storage), and the docs publish per-service minimums and scaling signals. Upgrades within a major version apply database migrations automatically on start, and floating major tags (`langfuse:4`) are supported. Most relevant for agents: Langfuse added **langfuse-lite**, a local emulator that runs as one process with one SQLite file, no Docker and no account, for development and **coding-agent sandboxes**, with a `push` command to move data to a full instance later.

## Detailed notes

### Deployment options and architecture (Self-hosting overview)
- Options: Langfuse Cloud (managed); Docker Compose ("local use and testing", single VM, no high availability, scaling or backups); Kubernetes (Helm) for production; AWS, Azure and GCP guides (Terraform); Render and Railway (community-supported).
- Components: **Web** (UI and APIs), **Worker** (async event processing), **PostgreSQL** (transactional data), **ClickHouse** (traces, observations, scores), **Redis/Valkey** (cache and queue), **S3/blob storage** (raw events, multimodal attachments), plus optional LLM API and AI Gateway.
- Design choices for resilience: web writes incoming batches to S3 first and queues only a reference in Redis; worker later ingests into ClickHouse, so spikes do not overload the database and a temporary database outage should not lose data. Prompts and API keys are cached in Redis. Long migrations run as background jobs to cut upgrade downtime.
- "Langfuse OSS and Enterprise use the same codebase as Langfuse Cloud."

### Docker Compose
- Seven services: web, worker, AI Gateway, ClickHouse, MinIO, Redis, Postgres. About 980 MB of compressed images. VM: at least 4 cores, 16 GiB memory, 100 GiB disk (e.g. t3.xlarge). Host ports 3000, 9090, 3031.
- Setup: clone the repo, generate a `.env` of random secrets with a provided shell snippet (it refuses to overwrite an existing `.env`), `docker compose up -d`, poll `/api/public/health` (ready after about 2–3 minutes). No default admin account: the first sign-up creates the first user; headless initialisation can pre-create org, project, keys and user.
- Apple silicon alternative: Apple's `container` runtime.

### Kubernetes (Helm)
- By default the chart deploys the app containers **and** the data stores; each store can point to an external service instead. For production, managed blob storage (S3/GCS/Azure Blob) is recommended over the bundled SeaweedFS.
- Prerequisites: Kubernetes 1.28+ (for the ClickHouse operator), and from chart v2.0.0 cert-manager and the ClickHouse operator installed once per cluster when ClickHouse is bundled. Fully external data stores avoid the operator.
- The chart is versioned independently of the server, with its own major versions (chart v1 → v2 migration for bundled stores).

### Minimum infrastructure and scaling
- Minimums: web 2 CPU / 4 GiB; worker 2 CPU / 4 GiB; Postgres 2 CPU / 4 GiB; Redis/Valkey 1 CPU / 1.5 GiB; ClickHouse 2 CPU / 8 GiB; blob storage serverless S3 or SeaweedFS/MinIO (2 CPU / 4 GiB).
- Scale workers on CPU (above 50% on a 2 CPU container means saturated) or on the queue-depth metric `langfuse.queue.ingestion.depth` (tag `type:waiting`) via StatsD or CloudWatch.
- Split web into an ingestion deployment and a UI deployment under high load (route `/api/public/ingestion*`, `/media*`, `/otel*`). ClickHouse scales vertically; at least 16 GiB for larger deployments.

### Upgrades
- Minor/patch updates are "non-disruptive and are automatically applied"; migrations run on start. Use major tags `langfuse/langfuse:4` and `langfuse/langfuse-worker:4` to float within a major. Major upgrades follow migration guides (v1→v2, v2→v3, v3→v4). SDK majors can require a minimum server version (upgrade server before SDKs).

### License keys
- All core features and APIs are in the open-source edition without a key. Enterprise and Government keys add project-level roles, protected prompt labels, retention policies, server-side masking, audit logs, UI customisation, SCIM and org/instance management APIs, external media storage and IAM-role auth. Government adds FIPS mode and no telemetry; Enterprise sends limited telemetry for license compliance. The key is one env var on web and worker.
- LICENSE: code under `ee/` directories is under a separate license; everything else is MIT (copyright line names ClickHouse, Inc.).

### langfuse-lite
- "a local emulator of Langfuse for development and coding agent sandboxes": one process, one SQLite file, no account, Docker or databases. Start with `npx -y langfuse-lite serve` or `uvx langfuse-lite serve`; SDKs point at `localhost:3000` with placeholder keys.
- A CLI reads the SQLite file so **an agent can verify its own traces and experiment runs from the terminal** (`observations`, `tree`, `runs`, `compare`, read-only `sql`, `export` to one HTML file, `push --to <url>` to copy data into a full Langfuse). Python package adds pytest fixtures.
- Scope: tracing, scores, datasets, experiment runs, OpenTelemetry ingestion. Not included: prompt management, evaluators, dashboards, access control, media.
- Limits: beta and "an experiment"; no authentication, single tenant, not hardened, no API-compatibility guarantee, not built for load. Instrumentation code stays the same when moving to Cloud or self-hosted.

## Key quotes
1. "Docker Compose is for local use and for a single test VM." (Docker Compose page)
2. "Langfuse OSS and Enterprise use the same codebase as Langfuse Cloud." (Self-hosting overview)
3. "Updates within a major version are designed to be non-disruptive and are automatically applied." (How to upgrade)
4. "It runs as one process with one SQLite file, without an account, Docker, or databases." (langfuse-lite)
5. "langfuse-lite is a local emulator for development, not a way to run Langfuse." (langfuse-lite, Limitations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-034 cites Langfuse for observability and learning | This record adds the self-hosting footprint: production needs six services incl. ClickHouse; a 4-core/16 GiB VM is the Compose minimum | ✅ adds detail |

## Relevance to our framework
- **(a) Factory deployment per client size.** Pattern to copy: **one codebase, three packagings** (Compose on one VM, Helm, managed), **automatic migrations on start within a major**, floating major image tags, and published per-service minimums. Pattern to avoid: Langfuse's production stack is six stateful services; a factory that must run on a founder's VPS should not depend on ClickHouse/Redis/S3 by default. If we self-host Langfuse for traces, it becomes the heaviest part of a small install; for small clients prefer Langfuse Cloud or an OpenTelemetry exporter that can be switched later.
- **(b) Agent sandboxes.** langfuse-lite is the right shape for tools inside a sandbox: one process, one SQLite file, readable by the agent through a CLI, with a later `push` to the real system. We can use it so agents verify their own LLM traces and evals inside a run without network access to a shared instance.
- **(c) Booting client apps.** For client apps that use Langfuse, agents can boot langfuse-lite instead of the seven-container stack when the test only needs tracing; use the full Compose stack only when a test touches prompts, evaluators or dashboards.
- **(d) Thin and vendor-neutral.** MIT core, self-hostable, with enterprise features behind a key and a separate `ee/` license; mature (v4, Helm chart v2, Terraform modules). The "lite emulator plus push" idea is a good model for our own Line B: a single-process factory mode that can migrate its data into the full deployment.
