# VS-6: agentic defence wiring and e2e (plan-v0.8-security §5 VS-6, §6, §7)

Wave C owner. Everything stays off by default: with no `deploy.hooks`, no `deploy.depWatch` (with a
`scannerDigest`) and no `packs.security` pin, nothing is bound, ticked, loaded or queried (scenario
(cs)). X-1 matches except the one documented `scan` change.

## Requests applied
- **local-mode §1** `gates/sandbox.ts` local branch + `gates/sandbox-local.test.ts` (as given). (cu)'s
  run case now runs (it enables itself on the exported gate). **§2** `poc-setup.sh` keeps the
  hand-written `deploy:` block (awk, top-level key to next top-level key, comments kept; checked
  idempotent on a sample) and says `local mode`; guides 01/troubleshooting, `/factory-setup`,
  `/factory-doctor`, `core/README.md` §1/§8 updated. shellcheck (`lint-sh`) clean.
- **X-1**: the snapshot re-recorded for one line only: `stdin.scan` (VS-2's `packs/core/kit/scan.md`
  adds a `scan` stdin sentence to the core pack). Also the `validate` case now pins the fixture's
  route (`anthropic-api`, what it was recorded on) so `ASF_E2E_ROUTE=seat` checks the same install.
- **VS-1**: `@asf/service` depends on `@asf/webhooks` (and `@asf/script-monitor`, `@asf/advisory-osv`);
  lockfile updated, `--frozen-lockfile` clean. Spec barrel exports `effectiveAlertSources`,
  `EffectiveAlertSource`, `isLogWatchSource`. docs/security README raise key → `log:<app>#<rule>`.
  SETUP.md drops the `lanes.log-watch` line (no lane is read; pin `packs.security` instead). §5
  (`toRun` NULL→'') noted, no change; §6 (`unknown_rule`) not done (optional).
- **VS-2**: executor launches `scan` (core scan kit + the locked security pack's card and skill,
  `addOnKitText`; missing → `no-kit-text`); `AlertRaiseInputSchema` for an alert run's scan step
  (MCP door and sink); pages per §2 (dashboard from `rules.yaml` at the protected head only); ours
  `{kind, count}`. §4: the example rules gained numeric "from the fields alone" lines.
- **VS-3**: `setCooldownVersion`/`cooldownVersion` on `StoreQueries`; user files + variables in every
  run step (`run/pm-files.ts`, files in `pm/` beside the worktree, `npm_config_userconfig` and
  `UV_CONFIG_FILE` relative to the worktree, plus `packageManagerEnv()`); the exception for an `sre`
  `security-update` run (`cooldownException`, OSV `MAL-` check on the fixed version, row written
  first); the post-install check before every push (`publish/lockfile-check.ts`, publish check
  `lockfile-check` → run `checks`); the blocker in `judgeHead` and `AutoMergeFacts.cooldownVersion`;
  the PR body names the version, its publish time and `would auto-merge: no (cooldown-exception)`.
  Not done: the service itself running `INSTALL_PLAN` (defence-fix §6): the service runs no install
  today (the agent does), so there is no call site; the variables and the check apply.
- **VS-4**: `forgeContract` lockfiles cases; `FakeForge.lockfiles` skips `node_modules` and unsafe
  paths; `EventFields.package/version` + FakeTracker checks. `events/fields.ts` does **not** fill
  them: inv-87's test keeps package names out of the tracker (the brief quotes them). §4
  `closedDepItem` (store, memory, watch skips within `KEY_BLOCK_DAYS`, never for `MAL-`).
- **defence-fix**: §1 folded as optional port methods (`markDepMalicious?`, `openMaliciousDeps?`,
  `releaseHookDelivery?`, `DeliveryLedger.release?`); §2 the store's `depWatch` port is always given
  (guard, poll cap), and `report.malicious` pages "rotate CI secrets" once per key; §3 poll ctx is the
  service context; §4 `store.triggers` passed whole; §5 scanner exec writes `databases` and maps
  `--local-db-path`. The poll's 20k-row dedupe window (C2 second half) is not changed here.

## Decisions 81 and 82
- **81** `gates/watch-fix.ts`: `dependency-manifest` is dropped only for an `sre` run of a non-private
  `security-update` item whose PR changes lockfiles (+ `package.json`/`pyproject.toml` lines of that
  package only), every added version is exactly the named fix and removed ones that package, and
  `checkLockfile` passes (source, age or the run's exception, `MAL-` denied). The other blockers
  (low-risk tier, review-optional repo, `cooldown-exception`) still apply. Tests: `watch-fix.test.ts`.
- **82** `watch/registry.ts`: GET `registry.npmjs.org/<name>` (`time[version]`) and
  `pypi.org/pypi/<name>/<version>/json` (earliest upload), name grammar per ecosystem, one encoded
  segment, `redirect: 'error'`, 64 MiB cap; anything unknown → null (fails the check). Wired in
  `createAdapters`; tests on fakes (`registry.test.ts`).

## VS-6 row
- `wiring.defencePortsFor`: `triggers` with hooks; `pagedKeys` with hooks or watch; `depWatch` always;
  scanner only with `deploy.depWatch.scannerDigest` (new optional field), run by
  `watch/scanner-exec.ts` (closed proxy plan, no secret, the pinned image); OSV only with
  `depWatch.osv: true` and through `publicRowsOnly` (public rows, `privatePrefixes` case-folded and
  PEP 503-normalised: security review 6).
- `main`: `ctx.defence`, the hooks route (`triggers/listen.ts`), the watch's minute timer and the
  ledger purge (`loop.createDefenceTimers`), `RunningService.defence`. Alert runs: the worker's
  `startAlert` (`run/alert-run.ts`): one `scan` step from the alert store's fields, no credential,
  model-only egress (`modelOnly`, `planIsModelOnly`: inv-90), `alert.triaged {verdict}`, ended by
  `TriggerStore.endAlertRun` (no `running→done` edge added). Scan steps start only on alert runs.
  MAL- guard (inv-88) in the executor: no app credentials while the app has an open `MAL-` item.
- Pages, digest (`security`, `alerts`; CLI and Slack lines), `factory-admin depwatch [--app]`.
- Contract additions: events `alert.triaged`, `alert.capped`; publish check `lockfile-check`;
  `EffectiveConfig.addOnPacks.security`; subset table admits `packs.security`; migration: `scan` in
  `run_steps_kind_check` (in the unreleased defence migration).

## Scenarios (§6 → letters)
(ce)→**cm** watch, (cf)→**cn** fast lane, (cg)→**co** `MAL-`, (ch)→**cp** benign alert, (cj)→**cq**
suspected alert, (ck)→**cr** refusals and caps, (cl)→**cs** off by default. cm, cn, co, cs run on both
routes; cp, cq, cr on the key route only (decision 69). `ct` is unused. On fakes (scanner, OSV,
registry, pages); fake claude learned the `scan` kind.

## Not done / for the owner
- A real OSV-Scanner spike run (defence-fix §5) and FL-1's real pnpm run.
- Security review 11 (local mode + hooks) and correctness 12 (`budget/month.ts`) left as found.

## Checks
- Whole-tree `tsc -b`, Biome (core + packs), dependency-cruiser, licence gate, `lint-sh`: clean;
  `pnpm install --frozen-lockfile` clean.
- Full suite (`scripts/dev-pg.sh run -- pnpm test`, default key route): 8693 passed, 39 skipped, 1
  failed: `code-health` `automerge.test.ts`'s blocker list predated `cooldown-exception` (VS-0's);
  fixed (the service adds it), file re-run 38/38. 466 of 467 test files green on that run.
- e2e with `ASF_E2E_ROUTE=seat`: 66 files, 159 passed, 2 skipped (by design: (cu)'s "until the gate is
  applied" case, and one existing skip); (cu)'s run case passes.
- Kit (`node --test packs/kit/test/*.test.mjs`): 120 passed, 2 skipped.
- Added after the full run and re-run alone: store `triggers.test.ts` 25/25 (`endAlertRun`, the
  itemless `scan` step).
