# Production Readiness Checklist at Mercari (mercari/production-readiness-checklist): README, Production Readiness Level, Design and Pre-production Checklists, "Check Production Readiness" guide, concepts "Automated Rollback" and "Automatic Datastore Backups"

> **Source record**
> - **ID:** S-387
> - **Author / org:** Mercari, Inc. (Mercari and Merpay architect and SRE teams)
> - **Type:** platform/repository  (folder: `platforms/`)
> - **Date:** last commit 2021-05-17 (shallow clone); copyright 2020
> - **URL:** https://github.com/mercari/production-readiness-checklist
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files named in the title (repo clone)
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (repository is MIT-licensed, so fuller reuse would be allowed with the notice; we keep notes and short quotes)

## Summary
Mercari published the checklist its teams must pass before a microservice takes real customer traffic. Two gates (a **design checklist** before coding, a **pre-production checklist** before release) and three **readiness levels chosen by SLO**: A critical (>99.9%), B standard (99–99.9%), C experimental (95–99%). Level C, the experimental tier, is a compact "lightest baseline": unit tests in CI, automated build and deploy, tracing, actionable alerts, JSON logs to stdout with request IDs, liveness probe, non-root container, secrets in a secret store, no sensitive data in logs, authentication, authorization, TLS, a design doc, owner contact, automatic database backups. Rollback automation, Dependabot, Sentry error tracking, zero-downtime deploys, tested recovery and on-call start at Level B. The review process is **self-check with evidence per item, then review**, and teams are told to **deploy to production before the review**, as long as real users are unaffected, because some checks need a running service.

## Detailed notes

### Structure
- Reference version of an internal checklist (internal checks removed); stack-specific to Go, Kubernetes, GCP and Datadog in places.
- **Design checklist** (before implementation) and **pre-production checklist** (before release; design items must still hold at release).
- **Levels by SLO:** A > 99.9% (services handling PII, money-critical or with large downtime damage), B 99–99.9% (standard, e.g. likes or notifications), C 95–99% (experimental features or small user subsets). If unsure, start at B.

### Design checklist (selected)
- General: stateless server (persistent data outside the container) and exclusive data ownership (only this service touches its store) at all levels; no strict deploy order from B.
- Security: authentication, authorization, TLS on the internet at all levels.
- Sustainability: SLOs and their owner, known dependency SLAs from B; on-call practices at A.

### Pre-production checklist (Level C items marked; others start at B or A)
- **Maintainability:** unit tests running in CI (C); automated build (C); automated deploy (C). From B: coverage over 80%, config overridable by env vars (12-factor), `.dockerignore`, no `latest` tag, **Dependabot**, automatic deploy in CI/CD, **automated rollback**. At A: automatic build in CI/CD, gradual deploy.
- **Observability:** tracing (C), actionable alerts (C), logs to stdout (C), JSON log format (C), request-ID annotation (C). From B: dashboards, warning alerts to Slack/tickets, critical alerts to PagerDuty, on-call rotation, profiling, **error tracking in Sentry**. At A: on-call playbooks.
- **Reliability:** manual scaling, CPU and memory limits, PodDisruptionBudget, liveness probe (C). From B: autoscaling, capacity planning, **zero-downtime deploy**, graceful shutdown and degradation, readiness probe, network timeouts. At A: smart retries.
- **Security:** non-root container, secrets in Kubernetes secrets, no sensitive information in logs (C). From B: security design review by the security team.
- **Accessibility (documentation):** design doc kept current, description, owner contact, repo link, user docs link, SLOs on the dashboard (all at C).
- **Data storage:** **automatic backups** enabled (C, for Cloud SQL and Spanner). From B: minimal operator privileges, **recovery from backup defined and tested**, minimal DB user privileges. At A: recovery in under 2 hours, practised every 6 months, point-in-time recovery.

### "Check Production Readiness" guide
1. Choose a level (needs defined SLIs/SLOs).
2. Open a GitHub issue from a template.
3. The owning team verifies each item and **provides evidence** (tickets, screenshots, docs, test results); not-applicable items need a reason.
4. Ask for review (Mercari architect team or Merpay SRE).
- Teams should normally deploy to production before opening the check, without exposing users, because capacity, dashboards, alerts and profiling can only be validated on a deployed service.

### Concept pages
- **Automated rollback:** roll back to an older version in one command (script, CI pipeline, Spinnaker), documented. Warns about database migrations: old code may not handle a new schema, and rolling a schema back can lose data, so design upgrades and rollbacks with compatibility tested before release.
- **Automatic datastore backups:** on a schedule or before risky events (schema changes, manual operations, releases); lists causes from accidental deletion and bad migrations to ransomware, and cites the 2017 GitLab database incident.

## Key quotes
1. "the checklist you must meet before production deployment" (README, on the pre-production checklist)
2. "If you find yourself having a hard time choosing the right level, a general advice is to start from Level B" (Production Readiness Level)
3. "you should normally deploy your service to the production environment before opening the PRC" (Check Production Readiness)
4. "If evidence is not provided the review process will take much longer" (Check Production Readiness, step 3)
5. "Automated Rollback means that a service can be rolled back to an older version in one command." (concepts/automated-rollback)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/onboarding: readiness levels per app, with gaps turned into fix PRs | Mercari also uses levels, but chosen by SLO and business criticality, with an evidence-backed self-check then a human review | ✅ consistent; adds "level chosen from SLO" and "evidence per item" |
| S-252 (DORA): deployment events and change fail rate | Mercari requires automated deploy at every level and automated rollback from B, the preconditions for measuring those metrics | ✅ consistent |

## Relevance to our framework
- **(a) Idea to first spec:** the founder picks one readiness level in the spec, phrased as an SLO and a data sensitivity ("experimental, no PII" = C; "paying customers or PII" = B). That single choice selects the checklist, like ASVS levels (S-381).
- **(b) Stack and scaffold:** Level C is a good template for the factory's **default greenfield baseline**: tests in CI, automated build and deploy, logs to stdout as JSON with request IDs, an alert, a health check, non-root image, secrets in the platform store, no sensitive logs, authn/authz/TLS, a design doc and owner, automatic backups. Most items are scaffold files or PaaS settings (S-383), not code.
- **(c) First deploy and handover:** reuse the process, not just the list: the factory deploys to production early (no real users yet), runs the level's checklist as a **production-readiness PR with evidence per item**, and a human reviews it. Merging that PR is the handover: the app enters normal lanes at that level, and moving C to B (adding rollback automation, Sentry, tested restore, on-call) becomes ordinary backlog work. Note the repository dates from 2021 and is Kubernetes/Datadog-specific; the items, not the tools, are what transfer.
