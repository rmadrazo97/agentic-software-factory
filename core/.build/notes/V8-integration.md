# V8 integration: v0.7 + v0.8 wave A + the five ahead packages (branch `v08-integration`)

Base: v0.7 closed, `ca96ddc` (origin/claude/upbeat-clarke-9lexc9). Work started on `648831c` (the
v0.7 fix round already in it) and was rebased onto `ca96ddc` (docs and progress only in between).
v0.8's migration `20261207000000000_launch` sorts after v0.7's `20261206000000001_key_route_fixes`.

## Commits (in order)
1. Wave A, cherry-picked (`e5fe146..v08-wave-a`, 7 commits): the five build-ahead packages, merge prep, contracts.
2. `v0.8 integration: wave A on v0.7`: lockfile regenerated on Node 24, Biome's export order.
3. Ahead patches, `git am -3`: people, replay, ops infra (dump-s3, deploy kit), kit, onboarding.
4. `people and replay on the V8-0 contracts`; `fold ahead-v08-ops`; `kit wiring`; `fold ahead-v08-onboard`;
   `test fixes and notes` (this file).

## Conflicts and how they were resolved

### Wave A onto v0.7 (V8-0's "expected conflicts", all as predicted)
| File | Resolution |
|---|---|
| `.dependency-cruiser.cjs` `ADAPTERS` | v0.7's `route-key` + wave A's `tracker-github` (+ ops' `dump-s3` later); the stale `route-anthropic`/`route-openrouter` dropped |
| `packages/route-anthropic/package.json` (wave A's engines bump, deleted by v0.7) | deleted; `route-openrouter` did not reappear |
| `pnpm-lock.yaml` | took v0.7's, then `pnpm install` on Node 24 (`@types/node` 24.10.1, the new importers) |
| `api/src/actions.ts` `DigestView` | both: v0.7's `budget`, then wave A's `heartbeats`, `noOwner`, `valueNote`, `operatorSessions` |
| `api/src/config.ts` imports | v0.7's `states.js` imports + wave A's `HistoryLevel` |
| `api/src/events.ts` `LOG_EVENTS`, `api/src/export.ts` `EXPORT_MAP` | both blocks: v0.7's key-route events (with `run.deferred`), then v0.8's ten |
| `api/src/index.ts` | both: v0.7's `key-form.js`, wave A's `launch.js`, `launch-store.js` |
| `seams/src/index.ts` (4 hunks), `seams/src/types.ts` | union of the re-export lists; Biome re-sorted them |
| `service/src/context.ts` | both imports; `ServiceContext` keeps v0.7's `budget` and wave A's `tracker`, `dumpStore`, `people`, `heartbeat` |
| `service/src/main.ts` | both `notWiredBudget` and `notWiredLaunchParts` |
| `service/package.json`, `service/tsconfig.json` | both: `@asf/route-key` and wave A's five (`@asf/release` included) |
| `store/src/queries.ts` | both spreads: `keyRouteQueries`, `launchQueries` |
| store migration tests' `LATER_MIGRATIONS` | recounted with both rungs: full-line 6, observation 5, gates 4, sandbox 3, key-route 2 |
| `store/migrations/20261207…_launch.sql` | no textual conflict; its CHECK lists (`runs_trigger_check`, `runs_wait_kind_check`, `runs_auto_merge_blockers`) re-read against v0.7's two migrations: v0.7 changed none of them (it changed `runs_route_check`, `runs_reason_check`, `work_items_reason_check`, which wave A does not touch) |

`tsc -b` was clean right after the merge: no v0.7 behaviour needed a change.

### Ahead patches
| Patch | Conflict | Resolution |
|---|---|---|
| replay | `service/src/replay/index.ts` (add/add with V8-0's scaffold) | both: the scaffold `replayModule` (still refuses `replay-not-built`; main/wiring register it) and the ahead module's exports |
| ops | `.dependency-cruiser.cjs` | `route-key`, `tracker-github`, `dump-s3` |
| ops | `compose.yaml` | ops' (`image: ${ASF_SERVICE_IMAGE:?…}`; the build moved to `compose.build.yaml`) |
| ops | `Dockerfile` | ops' (pg_dump, age, `POSTGRES_IMAGE`) with Node 24 text (`node:24-bookworm-slim`) |
| ops | `scripts/lint-sh.sh` | ops' `deploy/` find; the operator-access hook find removed with its reference copy (below) |
| ops | `dump-s3/package.json` engines `>=22.22` | `>=24.11` |
| people, kit, onboard | none | |

## Requests folded and stand-ins removed (no `proposed-contract.ts` left in v0.8 code)
- **people** (already in wave A): `people/**` imports api (`PERSON_LEVELS`, `EffectiveLevels`, `OrgRoster`,
  `DeployListen`, `personActor`), seams (`Forge.teams`), `LaunchStore`'s person queries, `launch-context`'s
  `People`/`LevelReading` and `admin-command`'s `AdminCommand`. `people/types.ts` holds the two narrowings.
- **replay** (already in wave A): `@asf/release` is a service dependency; the vendored `release-replay.ts` and
  `proposed-ids.ts` are deleted. `replay/types.ts`: the api shapes, `StoredReplaySet<ReplayPlan>`,
  `replayStoreOf` (the stored plan is the whole `ReplayPlan`, re-hashed on read), `replayPeopleOf` (V8-0's
  "`ReplayPeople` is `People.authorize(…, 'replay')`"). api tightened now that v0.7 is in the tree:
  `ReplayRunnerFacts.route: ModelRouteName`, `.meterMode: MeterMode`, `NewReplayRun.lane: Lane` (replay
  passes `development`).
- **ops** (ahead-v08-ops 1 to 6): wave A's thin `DumpStore` is replaced by ops' tested one.
  - api `dump.ts`: `DUMP_NAME_RE` (any safe segment; the service's names are `dumpName(at)` =
    `asf-<UTC>Z.dump.age`, custom-format `pg_dump`, not wave A's `.sql.age`), `isDumpName`, `AGE_MAGIC`,
    `AGE_IDENTITY_MARK`, `AGE_RECIPIENT_RE`, `AGE_HEADER_MAX`, `checkAgeHeader`, `RESTORE_CHECK_FAILURES`.
  - api `DeployDumpSchema` takes ops' fields (`recipients` 1..4, `at`, `endpoint?`; an identity anywhere refused).
  - `install.restore_checked` gains `dump` and `failure` (both refinements kept).
  - `factory_state.last_dump_name`, `last_dump_counts` (launch migration, with a triple CHECK with
    `last_dump_at`); `FactoryState.lastDumpName/Counts`; `OpsStatePatch.lastDump {at, name, counts}`
    replaces `lastDumpAt`.
  - seams `dump-store.ts`: errors `refused|exists|not-found|denied|unavailable` + a reason (was
    `bad-name|exists|not-age|not-found|unavailable`); `dumpStoreContract` (9 cases), its fixtures and
    `FakeDumpStore` moved in from dump-s3.
  - service `ops/rules.ts`: `compareRowCounts`, `installGate`, `ageHours`, `OpsHealth`.
  - Root tsconfig references `dump-s3`; OWNERS rows. operator-access's reference hook is deleted; its tests
    run `deploy/hook/asf-session-hook` (ops request 6).
  - Node 24 only: the fake S3 server's million 7-byte writes failed (`writev` EINVAL → client hang-up);
    it now writes at most 256 chunks.
- **kit** (no contract asked): CI step `node --test '../packs/kit/test/*.test.mjs'`; Biome lints `packs/kit`;
  OWNERS rows. The parity test against the built `@asf/release` passes on wave A's release.
- **onboard** (ahead-v08-onboard 1 to 3): api `steps.ts` (`ONBOARD_LEVELS_V08`, `LEVEL_TRIGGERS`,
  `LEVEL_CHECKS`, `SMOKE_RESULTS` + `OnboardReport.smoke?`, `HISTORY_LIMITS`, `AggregatePathSchema`,
  `HISTORY_NOT_COMPUTED`, `HistoryAggregatesSchema` + `OnboardInput.history`), `states.ts`
  (`ONBOARD_TRIGGERS`, `REFUSED_APP_TRIGGERS`), `config.ts` (`HISTORY_MODES`, `OnboardingRender.level` 1..4),
  `pack.ts` (`agents.sre?`). `onboard/constants.ts` keeps the module's own values. Amendments:
  - `OnboardInput.history` is **optional** (nullable): the worker (V8-9) does not pass it yet.
  - The nested `EffectivePolicy.dataBoundaries` is **not taken**: wave A's flat `history` stays; absent reads
    `none` (fail closed, V8-0's rule; the module had defaulted to `aggregates`). The onboard test fixture
    sets `history: 'aggregates'` as V8-2 will.
  - spec `renderOnboarding` refuses levels 3 and 4 (`onboard.level-mismatch`) until V8-2 renders them.
  - The core pack's onboard skill names the optional `smoke` (the schema lint requires every field).

## Other fixes
- `packs/core/src/lint.test.ts` "a golden build input that fails the shape" used `TICKET-1`, a valid key since
  wave A widened keys to `<prefix>-<n>`; it now uses `ticket-1`.
- `api/src/launch.test.ts`: the restore-check and dump cases use the folded shapes.

## Verification (Node v24.22.3, Postgres 16 via `scripts/dev-pg.sh`, own dir and port, stopped after)
| Step | Result |
|---|---|
| `pnpm install --no-frozen-lockfile`, then `--frozen-lockfile` | ok |
| `tsc -b` (whole tree) | ok |
| Biome (`. ../packs/core ../packs/kit`), `lint-sh` (23 files) | ok |
| dependency-cruiser | ok (1001 modules) |
| Licence gate; pack lint; validate:examples | ok |

Tests, one project at a time (passed / skipped, 0 failed):

| Project | Tests | Project | Tests |
|---|---|---|---|
| api | 461 | tracker-github | 70 |
| seams | 237 / 1 | value | 141 |
| store (Postgres) | 367 | heartbeat | 296 |
| spec | 527 | operator-access | 113 |
| service (Postgres) | 1779 / 1 | release | 207 |
| cli | 218 | dump-s3 | 45 |
| slack | 236 | pack-core | 189 / 2 |
| mcp | 191 | kit (`node --test`) | 77 / 1 (actionlint absent) |
| proxy | 423 / 10 (root cases) | e2e, default route | 122 / 1 |
| | | e2e, `ASF_E2E_ROUTE=seat` | 118 / 1 |

**5817 passed, 17 skipped, 0 failed.** Two failures on the first pass were fixed and rerun: `api/src/launch.test.ts`
(wave A's dump and restore-check cases, now on the folded shapes) and e2e `(al)` (every action on all doors:
it now sends `replay` on MCP and Slack; it answers the scaffold's refusal, never `unavailable`). The e2e
suite had not run on wave A.

## Open items for wave B
- **V8-1**: build `store/src/launch.ts` (still placeholders); map `last_dump_name/counts`; check replay runs
  against v0.7's `runs_spend_note_seat` (a replay run on `seat` needs a spend note) and the key-route run
  triggers; run `MemoryReplayStore`'s cases on Postgres.
- **V8-2**: subset rows for `apps.*.triggers` (`ONBOARD_TRIGGERS`; refuse `REFUSED_APP_TRIGGERS`) and
  `dataBoundaries.history` (fill `aggregates` as the Policy default into `EffectivePolicy.history`); render
  levels 3 and 4 (`LEVEL_TRIGGERS`); `loadPack` reads `agents/sre.md` into `CorePack.agents.sre`.
- **V8-7/V8-9**: `onboardStep` calls `onboardStepFacts` and passes `history` (then make it required);
  `onboard/report.ts` keeps `smoke`; the pack's `detect`/`baseline`/`level` emit `smoke` (request §7);
  wiring's `v08` deps for the control publisher (request §5); the af e2e expects the three drafts.
- **V8-8**: replace `notWiredLaunchParts().people` and the `people/admin.ts` scaffold with `forgetCommand`.
- **V8-10**: wire `createReplay` into `replayModule` (scaffold still refuses); where an app's baseline test
  command is stored (`ReplayAppFacts.testCommand`, request §6) is still open.
- **V8-11**: `ops/dump.ts`, `ops/restore.ts`, `health.ts`, `ops/access.ts`, the `factory-admin` binary; wire
  `s3DumpStore` from `DeployConfig.dump`; `EXPORT_MAP` rules for `operator.access`/`patch.stale`; README's
  `ASF_SERVICE_IMAGE` line (request 6); OS users `asf-read`/`asf-ops` are an owner call (OP-1).
- **V8-12**: kit request 4 (`DeployConfig.image` pin, `factory-admin ring0-counts`), 5 (checklist lines); one
  exported `MERGED_LABEL` in tracker-github for the kit's port.
- **forge-github**: the five v0.8 reads are still placeholders (`unavailable`): assign them (V8-0's note).
- Spike S8 has not run (V8-0's list of what depends on it stands).
