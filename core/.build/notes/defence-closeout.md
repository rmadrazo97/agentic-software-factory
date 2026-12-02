# Agentic defence and local mode close-out (decisions 74–82)

2026-12-02. Plan: `docs/poc/plan-v0.8-security.md`; design: docs/security/README.md "Agentic defence".
Reviews: `core/.build/review/defence-security.md` (11), `defence-correctness.md` (12). Fixes:
`core/.build/notes/defence-fixes.md`, `VS-6.md`, `e2e-v-fix.md`. Spikes: `core/spikes/security/RESULTS.md`.

## Result
- Gate (Node 24): `tsc -b`, Biome, dependency-cruiser clean. Full suite on Postgres 16: **8694 passed, 39 skipped,
  0 failed**. Seat-route e2e: 158 passed, 2 skipped; one Slack scenario failed once under load and passes alone (twice).
- Two time-of-day test faults fixed (scenario (v) near midnight; the alert day-cap test in the first hour of the UTC day).

## What it adds
Alert intake on `/v1/hooks/*` (POST, 8 KiB, bearer checked before the body, 7-day ledger after the caps, tamper signal);
alert `scan` runs with no credentials and model-only egress; the security pack (script monitor, log triage, private
raise and page); the fast lane (security class claimed first); the daily dependency watch (OSV-Scanner rows in a
sandbox with no egress; OSV queries only with `osv: true` and public rows only; dedupe, aliases, `MAL-` denied fail-closed,
per-app caps); the cooldown exception for the advisory's named fixed version (pnpm only) with a post-install lockfile
check on version, source and integrity; decision 81 (watch fixes exempt from the dependency-file blocker on review-optional
repos) and 82 (read-only npm/PyPI publish-time lookups); the log-watch kit (generic, no tool chosen); local mode
(`deploy.mode: local`: Lima VM, seat route, own repos only, `clientWork: false` required, shown in health/status/digest).

## Open
- One real OSV-Scanner v2.2.2 run to confirm its offline flags; the pnpm exemption on a real project (FL-1 follow-up).
- The service does not run installs itself (`INSTALL_PLAN` is written for the sandbox); review items S11/C12 deferred.
- Alert runs need a key route; locally they are proven on fakes (decision 69).
- v1.x branches must be rebased: drop the moved TRG/SEC hunks and migrations (plan §3 step 7).
