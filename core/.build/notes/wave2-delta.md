# Wave-2 delta (wave-0 owner, 2026-11-30)

Wave-2 requests applied before wave 3 (WP-15 e2e, WP-16 setup). Read this before you code against `api`, `seams`, `context.ts` or the service.
State: `tsc -b` passes for the whole workspace. Biome passes. dependency-cruiser finds no violations (346 modules). The licence gate passes. `pnpm install --frozen-lockfile` passes. `lint:sh` fails only on WP-16's `scripts/poc.sh`, which is still being written (SC2034).

## Tests (`scripts/dev-pg.sh run -- pnpm test`, all on one Postgres)
| package | pass | skipped |
|---|---|---|
| api | 107 | 0 |
| seams | 80 | 0 |
| store | 80 | 0 |
| spec | 199 | 0 |
| sandbox-poc | 48 | 2 (root/ssh only) |
| harness-claude | 113 | 0 |
| forge-github | 62 | 1 (live) |
| cli | 60 | 0 |
| launcher | 45 | 0 |
| mcp | 38 | 0 |
| slack | 112 | 0 |
| service | 375 | 0 |
| packs/core | 41 | 0 |
| e2e | 0 | 0 (no tests yet) |
| **total** | **1360** | **3** |

## seams
- `Pr.title: string` (untrusted, so mask it before you show it). FakeForge `getPR` and forge-github `mapPull` fill it. The forge contract checks it after `openOrUpdatePR`.
- `SANDBOX_CREATE_RULES.scheduledJob = 'scheduled-job'`.
- `commitFiles({ deletes })` now works in a bare repo. It uses `update-index -z --index-info` with mode 0. This means `FakeForge.pushAs(..., { deletes })` works too.

## api
- `request.refused.check` adds `trigger-not-allowed` and `config-invalid`.
- `brief.refused.check` adds `repo-not-owned`, `unknown-app`, `trigger-not-allowed` and `config-invalid`.
- The `run.start_refused` comment now says which checks fail the run and with which reason. Only the comment changed.

## context.ts
- `ServiceContext.health: HealthReporter { report(): Promise<FactoryHealth> }`. `FactoryHealth` is exported from here. Every test context must provide `health`:
  - The run test env uses `basicHealth`.
  - The intake harness uses an `unused` proxy.
  - `startService` uses WP-10's prober.
- `Publisher.publishStep(runId, stepId, worktree, extras?: PublishExtras)`, where `PublishExtras = { report?: StepReport | null }`. The publisher masks the report into the PR body under "Agent's claim (not verified)".

## service (follow-ups in owned files)
- WP-10:
  - `CoreContext` is removed. Use `svc.ctx.health`.
  - `health.ts` exports `HealthProbe` (= `HealthReporter` + `probe()`), and `index.ts` exports it.
  - `wiring.ts` imports the module folders statically. `importServiceModule` refuses paths that are not in `MODULE_EXPORTS`.
- WP-11: session-pr rows show the PR title. Refusal log rows carry the exact check. Tests use `import pg from 'pg'`.
- WP-12:
  - `status` calls `ctx.health.report()`. The cast and the fallback are gone.
  - The worker passes the validated build report to `publishStep`. After a timeout it passes `null`.
  - The test env records `extras` and imports `pg` directly.
- WP-13: `PublishExtras` comes from `context.ts`, and `FactoryPublisher` is an alias of `Publisher`.
- WP-14:
  - Fix steps pass their report to `publishStep`, so the PR body shows the latest claim. The PR comment stays.
  - The ci-check "no .github" test deletes the workflow instead of creating a second repo.

## manifests, OWNERS, CI
- `@asf/service` devDependencies: `pg`, `@types/pg` (catalog).
- `@asf/slack`:
  - New script `start` (`node dist/main.js`).
  - New subpath export `./testing` (`src/testing/index.ts`). It exports `FakeSlack`, `ownerMessage`, `PIN`, `DM`, `createStubApi`/`StubApi`, `API_TOKEN`, `BASE_URL`, the view fixtures, `memoryLogger` and `rawLogger`.
- `e2e` depends on `@asf/slack`, and `e2e/tsconfig.json` references `../packages/slack`. WP-15: `import { FakeSlack, createStubApi } from '@asf/slack/testing'`, plus `runSlackDoor` from `@asf/slack`.
- OWNERS:
  - `packages/service/src/index.ts` → WP-10.
  - `packages/slack/**` and `slack/manifest.yaml` → WP-17 `full` (plan §16 ring 0). The old slack line was malformed.
- CI `sshd` job: `ASF_SSH_KNOWN_HOSTS=$HOME/.ssh/known_hosts` goes into `$GITHUB_ENV`.

## Not applied
- WP-14 #2 is covered by WP-11 #2. `review/testing/db.ts` keeps `psql`, which works; switching is optional.
- WP-13 note: no `publish.unchanged` log event exists, and none was requested.
- WP-2 (spec still narrows the lane name to `development`) is unchanged and still WP-2's choice.
