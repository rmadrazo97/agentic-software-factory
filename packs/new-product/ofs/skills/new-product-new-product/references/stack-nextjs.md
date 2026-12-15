---
stack: nextjs
description: Next.js with TypeScript and Postgres, on Render by default. Replaceable; a second reference is added when a client needs one.
---
# Stack reference: Next.js, TypeScript, Postgres

Loaded when the pitch's `Stack` line starts with `nextjs`. It is the only stack reference in v1. Replacing it, or adding a second one, changes this file and one pitch line; no service, manifest or Policy change.

## Fit
- A web app that one monolith can serve: Next.js with the App Router, TypeScript, one Postgres database.
- One fast test command: unit tests plus one end-to-end browser test. Typed code is a preference, not a rule.
- Not for: a mobile app, regulated data, or a product that needs a separate backend service on day one. Those leave the standard path.

## Scaffold
A person does this once, in step 3, with the accounts from step 2.
- Run the official scaffolder at an exact version, for example `pnpm create next-app@<exact version> <app name> --ts --app --eslint --use-pnpm`, and accept its defaults otherwise.
- Keep the agent files the scaffolder writes. `core:onboard` adds its own text outside the framework's block and never rewrites it.
- Push the raw output as one commit. The commit message names every command and version that was run.
- Add CI and dependency updates from the forge's starter workflows (on GitHub: the Node.js starter workflow and Dependabot for npm and for actions). Re-pin every action to a full commit SHA and give each workflow a `permissions` block.
- Choose one migration tool in spec 1, not here. Migrations are committed files.

## Platform
Default: Render. The client's own platform wins; then this section is replaced, not extended.
- The app runs from a committed `Dockerfile`, built from the framework's standalone output. The image is the app's own; a later move to another platform reuses it.
- A committed `render.yaml` Blueprint holds one web service and one Postgres database, in one account and one explicitly named region. Write it from the platform's Blueprint documentation, or export it from the dashboard after the person has created the services there.
- The web service's health check path is the app's health route.
- Turn the platform's own auto-deploy off. The client's CI deploys on merge to the protected branch, by calling the service's deploy hook, which is stored as a secret of the protected deploy environment. The CI credential check passes before that secret is set.
- Test-mode keys of the bought services are set by a person in the platform's environment settings. Live keys wait for go-live.

## Previews
- Use the platform's own preview environments, if the client's plan includes them, with an expiry set in `render.yaml`. The factory opens none.
- A preview uses test-mode keys and its own empty database, never a copy of real data.

## Skeleton
Spec 1 builds the thinnest slice through every main part:
- One page behind bought auth in test mode, one write to and read from Postgres, one payment in test mode with its webhook.
- The access gate: every route requires sign-in, or a shared gate in middleware, until go-live.
- An `X-Robots-Tag: noindex` header on every response, set in the framework config, and a "not launched" banner in the root layout.
- One end-to-end browser test of the first slice, run in CI against a production build.

## Baseline notes
How the items of `checklists/baseline.md` look on this stack:
- Health check: a route handler that answers 200 when the app can reach the database, and 503 when it cannot.
- Logs: one JSON object per line on standard output, with a request id.
- Traces: register the OpenTelemetry SDK in the framework's `instrumentation.ts` hook and export over OTLP to the client's collector or vendor.
- Error tracking: install the vendor's SDK package and configure it by hand from its documentation, with the data collection setting chosen on purpose. Send one test error from the deployed skeleton and link the event in the pull request.
- Backups before go-live: a scheduled job runs `pg_dump --format=custom` against the database and stores the file in storage the client owns.

## Rollback and restore
- Rollback: redeploy the previous successful deploy from the platform's dashboard. On Render a rollback pauses auto-deploy; with CI deploys, also hold the deploy job until the fix is merged.
- Restore before go-live: create a new database instance and load the latest dump with `pg_restore --no-owner --dbname <new database URL> <dump file>`, then point the app at it.
- Restore after go-live: the paid database plan's point-in-time recovery, always into a new instance. The go-live checklist tests it once.
- Only a person runs these. A run writes them into `HANDOVER.md` and never runs them.

## Vendor knowledge
- `AGENTS.md` links the documentation of the framework's pinned major version, the platform, the database and each bought service.
- If the scaffolder or a vendor offers to install agent extras, decline. A vendor's skill folder may be copied into the app repo at a pinned commit by a pull request a person merges.
- Exit lines for `HANDOVER.md`: `pg_dump` for the database; each bought service's own user or data export; the committed `Dockerfile` for the app.
