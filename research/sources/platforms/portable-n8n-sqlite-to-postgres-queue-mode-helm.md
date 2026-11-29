# n8n self-hosting: install options, choosing the database (SQLite default, PostgreSQL for production), queue mode (main + Redis + workers, multi-main), production requirements, task runners as an isolation sidecar, and the Helm chart from single pod to queue mode

> **Source record**
> - **ID:** S-272
> - **Author / org:** n8n documentation
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents; the database page cites PostgreSQL versions "as of July 2026"; current as retrieved
> - **URL:** https://docs.n8n.io/hosting/ ; https://docs.n8n.io/deploy/host-n8n/configure-n8n/choose-n8ns-database ; https://docs.n8n.io/deploy/host-n8n/configure-n8n/scaling/enable-queue-mode ; https://docs.n8n.io/deploy/host-n8n/install-options/production-requirements ; https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-task-runners ; https://docs.n8n.io/deploy/host-n8n/install-options/install-with-helm (Markdown versions via `.md`); https://github.com/n8n-io/n8n/blob/master/LICENSE.md
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the six pages were read (hosting index via a summarising fetch; the others as Markdown, the queue-mode page through the multi-main section, the Helm page through upgrade). Not read: Docker Compose and one-line setup guides, the chart README's scaling guidance, the AWS Terraform guide, pricing
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (docs are copyrighted; n8n is under the Sustainable Use License, with `.ee.` files under a separate Enterprise license)

## Summary
n8n is a long-running, self-hosted workflow engine with the same "laptop to cluster" problem we have, and its docs make the steps explicit. It starts on **SQLite** (one-line setup, Docker Compose, or a single Helm pod with SQLite on a volume) and moves to **PostgreSQL** for production. Scaling is **queue mode**: a main instance receives triggers and webhooks and only creates executions; **Redis** holds the queue; stateless **workers** pull execution IDs, read the workflow from Postgres and write results back. More main instances (multi-main with leader election) need an Enterprise license and sticky sessions. SQLite is not supported in queue mode, and SQLite data does not carry over: the Helm guide starts queue mode as a new instance. User code runs in **task runners**, a sidecar the docs call the only isolation layer between user code and n8n.

## Detailed notes

### Install options (hosting index)
- One-line setup (needs Docker; quick, low-configuration); Docker Compose (multi-container, production, with databases); npm (local development or testing only, deprecated from n8n 3.0); cloud provider guides (AWS, Azure, GCP incl. GKE, DigitalOcean, Hetzner, Heroku, OpenShift); Helm chart.
- Without a license key n8n runs as the Community edition; Business/Enterprise keys unlock more.

### Choosing the database
- "By default, n8n uses SQLite to save credentials, past executions, and workflows." PostgreSQL is supported: the latest two maintained majors (17 and 18 as of July 2026) plus one more (16). Aurora PostgreSQL is experimental; other Postgres-compatible derivatives (AlloyDB, CockroachDB, YugabyteDB) are not supported.
- n8n Cloud itself uses SQLite on Starter, Pro and legacy Enterprise plans and PostgreSQL only on Enterprise Scaling plans.
- Configured with `DB_TYPE=postgresdb` and `DB_POSTGRESDB_*` variables (host, port, user, password, schema, TLS files). The n8n user must be able to create and alter its own tables (migrations).

### Production requirements
- PostgreSQL recommended for production; "n8n doesn't support SQLite in queue mode, and doesn't recommend it for multi-user production use."
- 64-bit Linux; Docker/Kubernetes images bundle the right Node.js.
- Storage: a persistent volume for the n8n data directory (encryption key, file logs, filesystem-mode binary data); in queue mode binary data goes to the database by default unless external storage (S3/Azure Blob, licensed) is configured.
- Redis holds queue state only; if Redis loses queued jobs, n8n does not rebuild them from Postgres and marks those executions as crashed.
- Ports: 5678 (UI, API, webhooks), 5432, 6379, 5679 (task broker, loopback by default). Put a reverse proxy in front; sticky sessions for multi-main; TLS at the proxy.

### Queue mode
- Flow: main handles timers and webhooks and generates (but does not run) an execution → passes the execution ID to Redis → a free worker picks it up → reads the workflow from the database → runs it → writes results to the database and notifies Redis → Redis notifies main.
- Each worker is a Node.js process that runs many executions concurrently (Helm page: up to 10 by default). Workers share the main instance's `N8N_ENCRYPTION_KEY` to decrypt credentials. `EXECUTIONS_MODE=queue` on main and workers.
- Optional webhook processors take production webhook traffic off the main pod.
- **Multi-main:** one leader runs at-most-once tasks (e.g. timers); followers take over if the leader dies. Self-hosted Enterprise only; not on n8n Cloud.

### Task runners
- Task runners execute user JavaScript/Python from Code nodes. Internal mode (child process with n8n's UID) is "insecure by design". External mode: a launcher in an `n8nio/runners` **sidecar container** starts runners on demand and connects to the broker over WebSocket; in queue mode each worker needs its own sidecar; runner and n8n image versions must match.
- The docs say task runners "are the only isolation layer between user-provided code and n8n" and require external mode plus hardening in production.

### Helm chart
- Official chart in `n8n-io/n8n-hosting`, published as an OCI chart on GHCR. Chart 2.0 was a release candidate at retrieval (production should use chart 1.x until final). Requires Kubernetes 1.25+, Helm 3.12+. Encryption key and runner token live in a pre-created Kubernetes Secret, not in values. The chart validates values against a schema.
- **Quick start:** standalone mode, one pod with SQLite on a persistent volume and two containers (n8n + runners sidecar); "needs no other services".
- **Queue mode:** needs Postgres and Redis (the chart does not install them; the guide deploys basic examples). The SQLite quick-start data "doesn't carry over to PostgreSQL, so queue mode starts as a new instance".
- Scale by values: `queueMode.workerReplicaCount`, webhook processors, `multiMain` (Enterprise license and sticky sessions). HPA/KEDA autoscaling guidance lives in the chart README.
- Upgrades: each chart release pins one n8n version; back up database, encryption key and volume first because new versions can change the database and `helm rollback` does not restore data; pass the values file instead of `--reuse-values`.

## Key quotes
1. "By default, n8n uses SQLite to save credentials, past executions, and workflows." (Choose n8n's database)
2. "n8n doesn't support SQLite in queue mode, and doesn't recommend it for multi-user production use." (Production requirements)
3. "Queue mode lets you run n8n at scale: a main instance receives triggers and webhooks, Redis queues the executions, and you scale by adding or removing workers." (Enable queue mode)
4. "Task runners are the only isolation layer between user-provided code and n8n." (Set up task runners)
5. "The quick start instance keeps its data in SQLite, which doesn't carry over to PostgreSQL, so queue mode starts as a new instance." (Install with Helm)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no earlier record covers n8n) | — | — |

## Relevance to our framework
- **(a) Factory deployment per client size.** Adopt n8n's ladder, but fix its weak step. Solo/VPS: one container, SQLite on a volume. Startup/SMB: same image plus Postgres. Cluster: main + stateless workers pulling run IDs from a queue, with state in Postgres. The lesson is the migration gap: n8n's SQLite data does not move to Postgres, so a client who outgrows the small install starts over. Our state store should either be Postgres from the start (a small embedded Postgres, as Coder does, S-273) or ship a tested SQLite → Postgres migration. Also note the Redis failure mode (lost queue = crashed runs); if we use a queue, it should be rebuildable from the database, or the queue should live in Postgres.
- **(b) Agent sandboxes.** Workers that pull an ID and read everything else from the database are the right shape for factory runners: no state in the worker, so workers can scale to zero. Agent runs that idle for hours should not hold a worker slot; persist the run and re-queue it when the wait ends.
- **(c) Booting client apps.** Not covered by this source.
- **(d) Thin and vendor-neutral.** Self-hostable but fair-code (Sustainable Use License), and multi-main HA and external binary storage are Enterprise features. That limits n8n as a component we would embed or resell in Line B; the architecture is the takeaway, not the product.
