# v1x-on-main: the v1.x modules built ahead, on main (v0.8 + agentic defence + local mode)

2026-12-02. Branch `v1x-on-main`, on `main` (a2f8e9e). Sources: `v1x-wave1`, `v1x-wave23`, `v1x-chat`
(81aae65), read from 9a1ac43 (the last v0.8 commit those branches share). Method:
`docs/poc/plan-v0.8-security.md` §3 step 7. Interrupted once by a container restart; the work in
progress was saved as 5a8fd94, reviewed, and split into the logical commits below (only lint fixes
added on top of it).

## Commits
1. Contracts (`api`, `seams`, `spec`, `store`, `service`, `forge-github`, `harness-claude`, `packs/core`,
   `docs/factory-as-code`): ACC, TRG's clock half, CMP seam (`RecipeRunner`, forge reads), ASK, CHT
   (decisions 64, 65), CUR (`context-review`), MAP (`readers`), PRS (`Redactor`), SHD, NPR
   (`ADD_ON_PACKS` += `new-product`).
2. One commit per module: `accept-screen`, `ask`, `campaigns`, `chat-team`, `curator`, `multi-app`,
   `redactor-presidio`, `shadowing`, `packs/new-product`.
3. Root wiring: `pnpm-workspace.yaml`, `tsconfig.json` references, lockfile, `vitest.workspace.ts`,
   dependency-cruiser module rules (`V1X_MODULES` beside main's `DEFENCE_MODULES`), licence gate,
   Dockerfile/dockerignore copy `packs/new-product` (workspace member; the lock switches it), OWNERS rows.

## Dropped (main already has it, in its security-reviewed form)
- `packages/webhooks/**`, `packages/script-monitor/**`, `packs/security/**`, `api/src/script-monitor.ts`:
  main's ports (VS-1 to VS-6) kept as they are; the v1.x branch versions are older.
- Hunks of `api/src/{steps,harness,raise,launch,deploy,events,export,store,pack,triggers}.ts`,
  `raise/src/input.ts`, `service/src/{credentials/registry,ops/pages}.ts`, `spec/src/{pack/addon,
  resolve/lock,index}.ts`: the `scan` rows, `RAISE_STEP_KINDS`, `AlertRaiseInputSchema`, `alert.raise`,
  `hooks`/`hook-secret`, `alert.received`, `TriggerStore`/`PagedKeys`, `runRegistryOf`,
  `loadAddOnPack`. Where both differed, main's security behaviour wins (e.g. `alert` left
  `REFUSED_APP_TRIGGERS`; hook intake, ledger and caps as main's).
- Migrations `20261210000000000_trg.sql` and `20261220000000001_sec.sql` (main's
  `20261208000000000_trg.sql`, `…0001_sec.sql` create those tables; else they are created twice).

## Restored / renumbered
- `20261210000000000_trg_schedule.sql` (new): the `schedules` table and `runs_form`'s `schedule` arm,
  what v1.x's trg migration held beyond main's. Schedule triggers stay v1.x: `schedule` stays in
  `REFUSED_APP_TRIGGERS`; `TriggerStore.scheduleFired?`/`markScheduleFired?` are optional on the port
  (no Postgres implementation until the clock lands; no tick runs without `DeployConfig.schedules`).
- v1.x migrations after main's last (`20261208000000003_dep_denied.sql`): `…10000000000_trg_schedule`,
  `…10000000001_ask`, `…20000000000_cht`, `…20000000002_map`. `LATER_MIGRATIONS` and the file counts
  fixed in every earlier migration test; `v1x-migration.test.ts`, `v1x-wave2-migration.test.ts` cover
  the new ones.

## Owner decisions
- 64, 65: in `chat-team` and `api/src/chat.ts` (from `v1x-chat`; `core/.build/notes/v1x-chat-decisions.md`).
- 70 (holds): nothing built for Teams, cloud model routes, Kubernetes/Line B, OpenBao or SPIRE.
- 71 (per-client Slack app): `chat-team/kit/manifest*.yaml` and README; `DeployConfig.chat.install`
  names registry entries of the client's own app; we distribute no app.
- 72 (hooks-only ingress): already true (CHT uses Socket Mode; the only webhook route is `/v1/hooks/*`).
- 73 (history on, no list = every channel the bot is in): `chat-team/src/channels.ts` gate and
  `ChatDeployConfigSchema` doc.

## X-1
`e2e/src/x1-default-install.test.ts` and its snapshot are main's, unchanged: no v1.x module changes
what the default install serves.

## Fixed after the port
- Biome: an unused import (`spec/src/pack/load.test.ts`) and a format (`spec/src/pack/addon.test.ts`).
- `forge-github` emulator: v1.x's `canRead` route was matched before main's decision-60
  collaborator-permission route and read its own empty table, so `Forge.permission` read `none` (3
  failures). One route and one table now; `setReadAccess` writes `setPermission`'s table, and
  `setReadAccessDown` makes that route answer 502.

## Checks (Node 24, Postgres 16)
- `pnpm install --frozen-lockfile` clean; whole-tree `tsc -b`, Biome (core + packs), dependency-cruiser
  (1440 modules), licence gate, `lint-sh` clean.
- Full suite (`scripts/dev-pg.sh run -- pnpm test`): 536 files, 9851 passed, 41 skipped, 3 failed (the
  emulator fault above); after the fix the two forge-github files pass alone (118 passed, 4 skipped in
  the package), and nothing outside `forge-github` uses the emulator: **9854 passed, 41 skipped, 0 failed**.
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 66 files, **159 passed, 2 skipped** (as at the defence close-out).
- X-1 snapshots unchanged, on both routes.

## Open
- Each module's wiring (service `wiring.ts` imports, the clock and its Postgres `scheduleFired`,
  the Slack team port, the accept page listener) stays for its module's own pull request.
