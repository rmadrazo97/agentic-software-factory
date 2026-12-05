# AU-11: one-command install, no limits locally, several factories (agent E, tag `setup`)

Branch `worktree-agent-a538eae7bef382df8`. Plan row: docs/poc/plan-autonomy.md AU-11. Switch: n/a (today's
install is instance `default`; every new key is optional and absent means today's behaviour).

## What is built

1. **Setup keeps each value as soon as it is valid (#2).** `core/scripts/poc-setup.sh`
   - App ID and client ID are saved the moment each is valid; a rerun asks only for what is missing
     ("Using App <id>; setup --redo github starts over. Still needed: …"). The "new App" page opens
     once (state `app-page-opened` / `identity-page-opened`, cleared by `--redo github`).
   - The key path is asked again (3 tries, `ASK_TRIES`) instead of exiting; `~`, quotes, surrounding
     blanks and drag-and-drop `\ ` escapes are cleaned (`clean_path`). Out of tries: a todo, IDs kept.
   - The identity App follows the same pattern (refuses the factory App's client ID, asks again).
   - All prompts read fd 3, opened once from `${ASF_SETUP_TTY:-/dev/tty}` (the test hook). No secret printed.
   - #3 (macOS grep) untouched.
2. **Core pack from the factory checkout (#4).** Optional `path` on the pack pin (factory.yaml
   `packs.<alias>.path`, lock `path`), `PACK_PATH_RE` / `isPackPath` in `@asf/api` (relative segments,
   none starting with `.`, at most 200 chars). The lock hashes the subtree only (`git cat-file -t
   commit:path` must be `tree`; then `ls-tree` of that tree id: links are never followed). Spec
   resolve: a path mismatch between lock and factory.yaml is `resolve.lock-mismatch` (core,
   new-product; the security add-on is taken only when paths agree). `factory install` writes/checks
   `path` (`--frozen`: a differing path is stale). Service `readPackTree(…, path)` reads that folder.
   Setup's default pin: this checkout's GitHub origin, `packs/core`, HEAD's vX.Y.Z tag, else HEAD
   if origin has it, else the newest commit origin has (with a warning). `--pack-url/--pack-ref/--pack-path`
   (ASF_PACK_*) pin another. Lock integrity, the hash lock, packs.allow and regular-files-only kept.
   Guide 01 step 4 is now "nothing to publish" (step numbers kept so cross-references stay valid).
3. **Plan check before rulesets.** `rulesets_plan_ok`: on a private repo, `gh api user` plan `free`
   → warns "rulesets on a private repository need GitHub Pro (or make the repository public)", skips
   the rulesets, adds a todo. An organisation repo or an unreadable plan goes on as before.
4. **Local run cap, one source.** `service/src/config.ts`: `DEFAULT_DAILY_RUN_CAP=10`,
   `LOCAL_DAILY_RUN_CAP=1000`, `MAX_DAILY_RUN_CAP=1000`, `defaultDailyRunCap(mode)`; `dailyRunCap` is
   optional and filled by mode at parse. Setup no longer writes the cap or keeps
   `~/.config/asf/setup/daily-run-cap`: it writes `dailyRunCap: N # yours …` only when chosen
   (ASF_DAILY_RUN_CAP, or an owner line already in service.yaml); a legacy state value is moved once
   into service.yaml and the state file deleted; an older setup's own unmarked `dailyRunCap: 10` with
   no state is dropped (so local gets 1000). Cloud keeps 10.
5. **Named instances (#18).** `@asf/api` local.ts: `DEFAULT_INSTANCE`, `INSTANCE_ENV=ASF_INSTANCE`,
   `isInstanceName` (`^[a-z]([a-z0-9-]{0,14}[a-z0-9])?$`), `instanceConfigDir/DataDir/LocalFile`,
   `instancePortBlock(n)` (base 7461 + 10n: api, mcp, accept, pg=base+3; block 0 keeps pg 7463).
   Folders `~/.config/asf/instances/<n>`, `~/.local/share/asf/instances/<n>`; VM `asf-<n>`; units
   `asf-<n>-service/-slack`, launchd `dev.asf.<n>.*`. poc.sh: leading `--instance`, `instances` verb,
   port claims across instances (named in the refusal), "in use by another program" check at `up`.
   Setup: `--instance`, `step_ports` picks the next free block, `factory-<n>` link, per-instance
   `mirrorRoot`, `packCacheDir`, Slack team token path. CLI: `factory --instance <n>` (or
   ASF_INSTANCE; only leading options are read), `factory instances [--json]`, status names the
   instance first when there is more than one. Slack door reads ASF_INSTANCE. Service: optional
   `mirrorRoot` in service.yaml. Default instance: every path, unit, port and file unchanged.

## Interfaces others may use

- `@asf/api`: `PACK_PATH_RE`, `isPackPath`, `LockedPack.path?`; the instance helpers above.
- `@asf/service` config: `defaultDailyRunCap`, `LOCAL_DAILY_RUN_CAP`, `DEFAULT_DAILY_RUN_CAP`,
  `MAX_DAILY_RUN_CAP`; `ServiceConfig.mirrorRoot?`.
- CLI deps: `CliDeps.instance?`, `CliDeps.probePort?`; `localPath(home, name, instance?)`.
- Schemas: `packSource.path`, `lockedPack.path` (optional).

## Tests

- `packages/service/src/setup-script.test.ts` (new, 32): #2 (wrong key path then right one, rerun
  asks only what is missing, page not reopened, `~`/quotes/drag-and-drop, identity App, no secret
  printed), plan check (Free+private skips with the Pro message; Pro, an unknown plan or a public repo goes on), cap (one source,
  legacy migration, ASF_DAILY_RUN_CAP validation, rendered YAML parsed by the service), instances
  (paths, blocks, claims named, port in use, name refused, status/instances, factory-<n> link,
  default unchanged), pack default (tag, HEAD, merge-base fallback, no origin).
- `packages/cli/src/instances.test.ts` (new, 11), `packages/cli/src/install-path.test.ts` (new, 12:
  lock path + subtree hash, outside change keeps the hash, full-SHA ref, stale path, `..`/hidden/abs
  refused, link/file/missing path refused, link inside refused, on the double and the real spec).
- Added: spec `resolve/packs.test.ts` (path read/format, schema refusals, mismatch), service
  `packs/packs.test.ts` (readPackTree with path, refusals, PackSource load with path), service
  `config.test.ts` (cap by mode, 1001 refused, mirrorRoot).

## Open calls (safe default built)

- The factory pack is fetched through the App, so the App must be installed on the factory repo:
  owners on an upstream origin they do not own work from a fork. Setup adds a todo when the pack repo
  is not the control repo. The pinned commit must be on GitHub (setup falls back to the newest pushed).
- Existing local installs whose service.yaml holds setup's own `dailyRunCap: 10` (unmarked, no state
  file) move to 1000 on the next setup run; an owner-marked or state-backed value is kept.
- The default instance keeps Postgres socket 7463 (same number as block 0's accept port; it is a unix
  socket, no clash). A named instance's accept page port is the owner's `deploy.accept.listen.port`
  (documented as the block's third port); setup does not write the deploy block.
- The team Slack door (CHT) is not instance-aware yet; the personal Slack door is.
- `pack.path` is not added to `factory explain` rows.

## Gate

Four CPUs ran five agents' suites at once (load average 28 to 40), so first runs timed out widely.

- `pnpm run check`: pass (build, biome, lint-sh 25 files, depcruise, licence gate).
- Full vitest suite under dev-pg: 571 files, 10320 tests. First run: 10217 passed, 62 failed, 41 skipped.
  Of those: 1 real (cli catalogue test: `instances` added to its local-verb list), 1 clock-dependent digest
  age (`1m14s` vs `1m15s`), the rest `Test timed out in 5000ms` or EADDRINUSE on the e2e port slices
  shared with other agents. Every failed file passed on rerun (`--maxWorkers=1`, plus `--testTimeout=90000`
  on the verification run only, no test changed); the port-race files were retried until they bound.
- Seat e2e (`ASF_E2E_ROUTE=seat`, project @asf/e2e): 76 files, 208 tests. First run: 170 passed, 36 failed,
  2 skipped (20 timeouts, 14 EADDRINUSE, 1 digest clock). All 24 failed files passed on rerun (same flags).
- AU-11's own tests: setup-script 32, cli instances 11, install-path 12, spec packs 62 (8 new), service
  packs 35 (3 new), service config 31 (3 new): all pass.
