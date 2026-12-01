# Agentic defence fixes (review: defence-security.md, defence-correctness.md)

Highest first. "S" = security review, "C" = correctness review. Requests: `core/.build/requests/defence-fix.md`.

| Finding | Outcome | Where / test |
|---|---|---|
| S1 / C4 (high) lockfile check read name@version only | **Fixed.** Each entry carries its source (npm `resolved`, pnpm `resolution`, uv `source` + artifact URLs) and integrity. An added version must be the public registry's own artifact of exactly that name and version, with a hash (npm `https://registry.npmjs.org/<name>/-/<base>-<v>.tgz` + SRI; pnpm `{integrity}` or that tarball; uv `pypi.org/simple` + `files.pythonhosted.org` + sha256), else `non-registry-source` (git, tarball, `file:`, other registry, bundled, missing hash). A version on the protected branch whose source or hash changed, or two copies of a new version with different bytes: `source-changed`. The excepted version obeys the same rule. | `egress/pm-config.ts`; `pm-config.test.ts` "sources and hashes" (npm, pnpm, uv) |
| S2 / C1 (high) `MAL-` guard failed open (later `MAL-` on an open item) | **Fixed.** New table `dep_denied` (migration `20261208000000003_dep_denied.sql`, backfilled from the watch's `event.item_opened` rows). A `MAL-` finding on an open item (incl. a forge alert's) calls `markDepMalicious`: private + flagged version, one transaction. Report gains `malicious[]` for the "rotate CI secrets" page (wiring). | `store/src/depwatch.ts`, `service/src/watch/watch.ts`; `depwatch.test.ts`, `defence-migration.test.ts` (backfill), `watch.test.ts` (later MAL-, forge-joined MAL-) |
| S2b / C2 guard read oldest 20,000 rows | **Fixed** for the guard: `openMaliciousDeps(app)` reads by app (indexed), no window. Fails closed (no test credentials, known versions still denied) on an open private item with no version, a store without the query, or a failed read. | same; `watch.test.ts` "fails closed" |
| C2 (second half) poll dedupe reads oldest 20k rows | **Handed** (request §1): needs a keyed `StoreQueries` method (api). | — |
| S3 (medium) ledger filled before the caps | **Fixed.** Intake rate cap before the claim; a delivery that does not wake (capped, rejected, ignored, error) gives its keys back (`release`; `store` `releaseHookDelivery`). The ledger holds woken deliveries only; `insertAlertRun`'s `(source, delivery)` check still stops a second run. Changed one v1.x test: a capped delivery is no longer recorded. | `webhooks/src/intake.ts`, `ledger.ts`, `store/src/triggers.ts`, `service/src/triggers/hooks.ts`; `intake-token.test.ts` (flood), `intake-github.test.ts`, `triggers.test.ts` |
| C9 (medium) transient failure looked like a duplicate | **Fixed** by the same release on `error`. | `intake-token.test.ts` "transient failure"; `intake-github.test.ts` |
| S4 / C3 (medium) forge-poll runs skipped the per-app cap | **Fixed.** `startSecurityRun` under `DEP_FIX_RUN_CAP` (3, shared with the watch); capped items resume on a later poll (`duplicate` alerts); cap unreadable: waits; no watch store: `background` (no fast lane without the cap). | `events/poll.ts`; `watch.test.ts` "forge-poll runs" |
| S5 (medium) install-time controls acted only after install | **Fixed (pure part) + handed.** `packageManagerEnv()` (variables outrank project files: checked locally on npm 11.19.1, pnpm 10.28.0 (not over `pnpm-workspace.yaml`, hence the flag), uv 0.11.32) and `INSTALL_PLAN` (lock without scripts, check, install `--ignore-scripts`/`--no-build`, scripts last; flags checked against local `--help`). Executor sequencing: request §6. | `pm-config.ts`; `pm-config.test.ts` "step environment" |
| S6 (medium) private names reach api.osv.dev | **Handed** (brief: VS-6 owns it). | — |
| S7 (medium) inv-88/90 not enforced at the executor | **Handed** (VS-6). Guard input changed: request §2. | — |
| C7 (medium) OSV-Scanner flags unproven | **Fixed in the adapter, run not proven.** v2.2.2 source/docs (cited in `scanner.ts`): without a local database an offline scan logs "could not load db" and exits 127. The job now writes one empty zip per ecosystem and runs `--offline --no-resolve --local-db-path=/scan/db`. Exit codes 0/1/128 confirmed from `internal/cmd/run.go`. No binary downloaded or run; the exec must write `databases` (request §5), then one spike run. | `advisory-osv/src/scanner.ts`; `index.test.ts` |
| S9 / C8 (low/medium) lockfiles dropped silently | **Fixed.** `GitHubForge.unwatchedLockfiles` (too-deep table names, known unsupported formats) and the watch shows them, plus any non-table or too-deep ref, as "not watched". | `forge-github/src/dependencies.ts`, `forge.ts`, `watch.ts`; `dependencies.test.ts`, `watch.test.ts` |
| S8 (low) unauthenticated clients filled in-flight slots | **Fixed.** Per-source in-flight cap (4); a token source's token is checked before a slot, and its deliveries do not use the shared pool. | `intake.ts`; `intake-token.test.ts` "slow unauthenticated bodies" |
| C10 (low) rule-less source capped at 2/hour | **Fixed.** No per-rule cap without a rule. | `store/src/triggers.ts`; `triggers.test.ts` |
| C11 (low) retries never got the exception | **Fixed.** A `retry` run of a `security-update` item takes it (store and `cooldownException`). | `store/src/runs.ts`, `pm-config.ts`; `fast-lane.test.ts`, `pm-config.test.ts` |
| C5 decisions 76/81/82 | **Handed** (brief: VS-6 owns 81/82; its `watch/registry.ts`, `gates/watch-fix.ts` are in flight). `publishedAt` kept unchanged. | — |
| C6 production wiring | **Handed** (VS-6). | — |
| S10 (low) token shape / decision 82 lookups | **Handed** (VS-6's `watch/registry.ts` already checks name grammar and encodes). `PACKAGE_TOKEN_RE` is api's. | — |
| S11 (low) local-mode guard self-attested | **Deferred**: `local-mode.ts` is outside both agents' paths (request §7). | — |
| C12 (low) old `alert` rows rank behind person-accepted | **Deferred**: `budget/month.ts` outside these paths (request §7). | — |
| MAL- re-brief of an already-open item | **Deferred**: the run already gets no exception (private item) and the version is denied; rewriting its brief needs an owner call. | — |

## Checks
- `tsc -b` whole tree: clean (at the time of the run).
- Biome: clean on every file this agent wrote. Two errors in the tree are VS-6's in-flight files
  (`watch/watch.ts` unused `KEY_BLOCK_DAYS`, `gates/watch-fix.ts`).
- dependency-cruiser: 11 errors, all from VS-6's in-flight edits (`context.ts` → `watch/watch.ts`
  type import closes cycles; `triggers/listen.ts` → webhooks; `run/{executor,alert-run}.ts` →
  script-monitor). None from these fixes.
- Tests: store 941/941 (Postgres), webhooks 474/474, advisory-osv 40/40, forge-github 228 (+8
  skipped). Service: every file touched here passes. 15 failures elsewhere (some counted twice from
  `dist/`), all in VS-6's in-flight files: `launch-context`, `run/sandbox-step`, `items/text`,
  `review/merge-site`, `replay`, and `watch.test.ts`'s inv-87 hostile-name case (failing since
  `events/fields.ts` started putting package names in tracker fields).
