# Langfuse Cloud Data Regions & Availability, Data isolation, Deployment Strategies (self-hosted), Telemetry (self-hosted) and hostnames contacted, plus the current Docker Compose stack and langfuse-lite status

> **Source record**
> - **ID:** S-365
> - **Author / org:** Langfuse documentation and the langfuse/langfuse repository (ClickHouse, Inc.)
> - **Type:** platform/repository: product documentation + repository file (folder: `platforms/`)
> - **Date:** living documents; current as retrieved. `docker-compose.yml` read at commit `17daefcb` (2026-11-29)
> - **URL:** https://langfuse.com/security/data-regions ; https://langfuse.com/security/data-isolation ; https://langfuse.com/self-hosting/security/deployment-strategies ; https://langfuse.com/self-hosting/security/telemetry ; https://langfuse.com/docs/langfuse-lite (all read as Markdown by appending `.md`) ; https://github.com/langfuse/langfuse/blob/main/docker-compose.yml
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ pages read in full except the telemetry page, read through the container-image-downloads section; from `docker-compose.yml` only the service names and image references were read
> - **Cited in:** —
> - **Agenda:** Q28, D6
> - **Content policy:** notes plus short quotes (docs are copyrighted)

## Summary
Langfuse Cloud has four fully separate regions (EU Ireland, US Oregon, Japan Tokyo, HIPAA Oregon), each in its own AWS account, with tenants isolated **logically** at the application layer by project ID, not by separate databases. Tracing data in ClickHouse is **not** replicated out of region, so a permanent region loss loses trace history; Langfuse recommends a blob-storage export to your own bucket. Self-hosting recommends one deployment with RBAC for most cases and one deployment per project only when compliance demands hard separation. A self-hosted instance needs no internet access; it phones home only for aggregate usage telemetry (switchable off in OSS, mandatory for Enterprise, absent for Government) and an update check. This record does **not** repeat the footprint and langfuse-lite notes of S-271; it confirms they are still current.

## Detailed notes

### Cloud regions and availability
- Regions: US `us.cloud.langfuse.com` (AWS us-west-2), EU `cloud.langfuse.com` (eu-west-1), Japan `jp.cloud.langfuse.com` (ap-northeast-1), HIPAA `hipaa.cloud.langfuse.com` (us-west-2). Each production region runs in its own AWS account; data, accounts and infrastructure are isolated between regions. Switching region means a new account and a data migration.
- Infrastructure is AWS, "partly managed by Clickhouse". Region choice guidance: compliance first ("GDPR often favors the EU region"), then UI and prompt-fetch latency; ingestion latency matters little because traces are sent asynchronously in batches.
- Availability: multi-AZ databases; RPO 10 minutes (Postgres point-in-time recovery), RTO 12 hours. Backups: Postgres 7 days, ClickHouse every 6 hours kept 4 days, S3 versioning 7 days.
- Cross-region backup: only Postgres (orgs, projects, users, API keys, prompts, datasets, configuration) is copied daily to a secondary region in the same jurisdiction (EU→eu-central-1, US→us-east-2, JP→ap-northeast-3). ClickHouse tracing data and S3 media are not; on permanent region loss historical traces and media are unrecoverable. Mitigation: continuous Blob Storage export to a customer bucket outside the region.

### Data isolation (Cloud)
- Multi-tenant SaaS; isolation is at the application layer by `projectId`, authentication and authorisation. No per-project deployment or database. Workers carry project context; exports use project-scoped paths and time-limited links.
- Project API keys are bound to one project (Basic auth; bearer auth only for score submission). Organisation-scoped keys (Enterprise) are privileged and should be limited to org-management workflows.
- Langfuse platform administrators can access projects for operational and support purposes.
- Public traces/sessions are an intentional exception to the membership check.
- The isolation boundary is in the annual external penetration test; Cloud is covered by SOC 2 Type II and ISO 27001.
- Self-host when you need a customer-controlled VPC, private connectivity, a dedicated infrastructure boundary or customer-operated database access controls.

### Deployment strategies (self-hosted)
- **Single deployment (recommended):** one Langfuse with organisations and projects per team/client/department and RBAC for separation; can be exposed publicly with SSO or reached by VPC peering.
- **Deployment per service or project:** full infrastructure isolation when compliance mandates it; use headless initialisation to pre-create org, project and API keys with the app stack. Costs: more resources and upgrades, no cross-project view, harder dataset and prompt sync, confusion for non-engineers.

### Self-hosted telemetry and egress
- Web container sends one aggregated event at most every 12 hours to PostHog EU (`eu.posthog.com`): version, the EE licence key if set, ClickHouse version, up to 30 user email **domains** with counts, counts of projects, traces, observations, scores, datasets, gateway keys/guardrails, etc. No raw traces, prompts, observations or dataset contents.
- Disable: OSS `TELEMETRY_ENABLED=false`; Enterprise self-hosted cannot disable it (licence compliance); Government sends none.
- Other hosts: `langfuse.com` update check from the web container (not configurable, fails gracefully); `langfuse.com/api/mcp` from the worker only if the in-app agent Halo is enabled. Browser-side: shields.io badge, a newsletter step (skippable with `LANGFUSE_DISABLE_SIGNUP_ONBOARDING=true`), onboarding videos from `static.langfuse.com`. Images are pulled from `docker.langfuse.com`.
- "Langfuse does not require internet access"; it keeps running if these hosts are unreachable.

### Footprint today (repository check against S-271)
- `docker-compose.yml` at `17daefcb` still has seven services: `langfuse-worker`, `langfuse-web` (both image tag defaulting to `4`), `langfuse-ai-gateway`, `clickhouse` (pinned 26.3.x), `minio` (Chainguard image), `redis:7`, `postgres` (default 17). This matches S-271.

### langfuse-lite status (re-check)
- Still "in beta and an experiment"; runs with `npx -y langfuse-lite serve` (Node.js 22.13+) or `uvx langfuse-lite serve`; stores `./.langfuse/lite.db`; implements the part of the public API used by Python SDK 5.x and JS/TS SDK 6.x for tracing and experiments; OTel exporters send to `http://localhost:3000/api/public/otel/v1/traces`.
- No authentication, single tenant ("anyone who can reach the port can read and write all data"), not hardened, no API-compatibility guarantee. Sends anonymous usage counts; off with `TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1`.

## Key quotes
1. "Each production Langfuse Cloud region runs in its own AWS account." (Data Regions)
2. "On the permanent loss of the primary AWS region, historical tracing data is not recoverable from Langfuse" (Cross-Region Backup)
3. "Customer data is isolated at the application layer by project scope, authentication, and authorization." (Data isolation)
4. "Langfuse does not require internet access." (Telemetry, hostnames)
5. "Enterprise self-hosted telemetry is used for license compliance and cannot be disabled." (Telemetry)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-271: Docker Compose has seven services (web, worker, AI Gateway, ClickHouse, MinIO, Redis, Postgres) | Same seven services in the current `docker-compose.yml` | ✅ confirmed |
| S-271: langfuse-lite is beta, one process, one SQLite file, no auth | Unchanged; adds Node.js 22.13+ requirement, SDK versions covered, and its own opt-out telemetry | ✅ confirmed |
| S-271: Enterprise sends limited telemetry for licence compliance; Government none | Confirmed, with the exact fields and hosts | ✅ confirmed |

## Relevance to our framework
- **(a) Preventing or containing compromise.** A self-hosted Langfuse can run with egress denied (only image pulls and optional update check), which fits the factory's per-sandbox egress proxy: the Langfuse host itself needs no outbound internet. langfuse-lite has **no auth**: if used inside a sandbox, bind it to localhost of that sandbox only and never expose it on a shared network.
- **(b) Limiting blast radius.** On Cloud the tenant boundary is application logic plus Langfuse staff support access; that is acceptable for most SMB clients but not for clients that need a dedicated boundary. For those, self-host **one Langfuse per client** (the "deployment per project" pattern) so a compromised Langfuse or key cannot expose another client's traces. In a shared factory-run instance, at least one project per client, with headless initialisation creating the project and an Application-scoped key at onboarding.
- **(c) Keeping it light.** Solo and SMB: Langfuse Cloud in the client's jurisdiction (EU for GDPR) with no infrastructure, plus a nightly blob export if trace history matters (ClickHouse data has no cross-region copy). Self-hosting starts at seven containers on a 4-core/16 GiB VM (S-271), so it is a mid-size or regulated-client option; OSS users should set `TELEMETRY_ENABLED=false` if they promise "no data leaves".
