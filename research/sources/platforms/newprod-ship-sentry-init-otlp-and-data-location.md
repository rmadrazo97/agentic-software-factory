# Sentry docs: "Sentry for Next.js" (AI-powered `sentry init`, wizard, data collection, verify), "OpenTelemetry Protocol (OTLP)" and "Data Storage Location"

> **Source record**
> - **ID:** S-385
> - **Author / org:** Sentry (Functional Software, Inc.)
> - **Type:** platform/repository (vendor documentation)  (folder: `platforms/`)
> - **Date:** undated pages
> - **URL:** https://docs.sentry.io/platforms/javascript/guides/nextjs/ + https://docs.sentry.io/concepts/otlp/ + https://docs.sentry.io/organization/data-storage-location/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ Next.js guide and OTLP page read in full (Markdown versions); 🟡 Data Storage Location read through a fetch summary
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted vendor docs)

## Summary
Sentry's day-one setup for a web app is one command. The new, **experimental, AI-powered `sentry init`** reads the project (respecting `CLAUDE.md`, `AGENTS.md` and `.cursorrules`), fetches current Sentry docs, installs the SDK, writes client, server and edge init files and re-reads them to verify; the older deterministic wizard (`npx @sentry/wizard@latest -i nextjs`) still exists and adds an example page that throws a test error from front end and back end. Error tracking ("Issues") and metrics are always on; tracing (including automatic tracing of AI library calls), session replay, logs and user feedback are opt-in. The SDK sends user identity data, HTTP bodies and query parameters by default (minus a denylist), which a `dataCollection` option narrows. Sentry ingests OpenTelemetry traces and logs over OTLP (not OTLP metrics), so an OTel-instrumented back end can report to the same place. **Data storage location (US or EU) is chosen at organisation creation and cannot be changed.**

## Detailed notes

### Sentry for Next.js
- Setup via the Sentry CLI (`curl https://cli.sentry.dev/install`, Homebrew or `npx sentry@latest`). Prerequisites: Next.js 14+, Node 20.19+, a Sentry account and project.
- **`npx sentry@latest init`** is AI-powered and "currently experimental". What it does: analyses project files and manifests (monorepos included) and respects AI instruction files; detects the framework and picks `@sentry/nextjs`; fetches official Sentry docs as the source of truth; installs dependencies; creates and modifies files (client, server and edge init, the Next.js instrumentation file, `withSentryConfig`); re-reads modified files to verify.
- Alternatives: the framework wizard `npx @sentry/wizard@latest -i nextjs`, or manual setup.
- Features: Issues (always on), Application Metrics (always on), and optional Tracing (server side includes "Agent Tracing" that instruments supported AI libraries: model calls, tool executions, token usage), Session Replay, Logs, User Feedback.
- **Data sent by default:** user identity data (IP, ID), HTTP bodies, URL query parameters; values whose keys match a built-in denylist (e.g. `auth`, `password`) are sent as `[Filtered]`. `dataCollection` turns categories off (e.g. `userInfo: false`).
- Logs: `Sentry.logger.info/warn/error` with attributes; integrations capture console, Pino, Winston, Consola logs. Metrics: `Sentry.metrics.count/gauge/distribution`.
- **Verify:** `sentry init` checks its files; to confirm events arrive, add a button that throws a test error; the wizard instead creates `/sentry-example-page` with a "Throw Sample Error" button. Errors thrown from browser dev tools are sandboxed and do not reach Sentry.
- Next steps listed: agent tracing for AI SDKs, tunnelling to avoid ad blockers.

### OpenTelemetry Protocol (OTLP)
- Sentry ingests OTel traces and logs via OTLP endpoints, directly from an OTel SDK or via a pipeline (OTel Collector, Vector, Fluent Bit; a Sentry Exporter routes to several projects). Managed platforms (Vercel, Cloudflare, Heroku) can send log and trace **drains**.
- OTLP metrics are not supported.
- To link traces: `propagateTraceparent` for a Sentry front end with an OTel back end; an OTLP integration when Sentry SDK and OTel run in the same service.

### Data Storage Location (fetch summary)
- Two locations: US (Iowa) and EU (Frankfurt). Chosen with a dropdown when the organisation is created. Once selected it cannot be changed; on SaaS the only way to switch is a new organisation, and Sentry does not move data between SaaS organisations.

## Key quotes
1. "The AI-powered `sentry init` flow is currently experimental." (Next.js guide, Install)
2. "It also respects AI instruction files such as `CLAUDE.md`, `AGENTS.md`, and `.cursorrules`." (Next.js guide, How does sentry init work?)
3. "By default, the SDK sends user identity data (IP address, ID, and similar) and other data like HTTP bodies and URL query parameters." (Next.js guide, Control the Data You Send to Sentry)
4. "Sentry does not support OTLP metrics at this time." (OTLP page)
5. "Please note that once selected, your data storage location can’t be changed." (Data Storage Location)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/signals: Sentry feedback carries the error, not the customer [S-317] | Not addressed here; this page covers setup | — not tested |
| S-278 / S-289: Sentry groups issues and Seer can autofix | Consistent: Issues is the always-on core product the setup enables | ✅ consistent (setup is the precondition for those flows) |

## Relevance to our framework
- **(a) Idea to first spec:** two observability questions belong to a human at spec time: **where data lives** (Sentry's region is permanent per organisation, so EU founders must decide before the first event) and **how much user data** monitoring may collect (the default sends IPs, bodies and query strings). Record both as policy, not code.
- **(b) Stack and scaffold:** the stack pack runs the vendor's own generator rather than hand-writing instrumentation. For unattended runs the **deterministic wizard** is safer than the experimental AI `sentry init`; either way the scaffold sets `dataCollection` explicitly and adds the throw-a-test-error check. Back ends that are not covered by a Sentry SDK can use OTel and send OTLP traces and logs to the same project; metrics need another sink.
- **(c) First deploy and handover:** the first deploy is not "done" until a test error from both front end and back end is visible in Sentry, with releases associated to commits (S-323) so the signals lane can link errors back to work items (S-317, S-278). This is the minimal observability that lets AMS take over: errors, logs and an alert, not dashboards.
