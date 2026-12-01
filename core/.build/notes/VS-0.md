# VS-0: agentic-defence port and contracts (plan-v0.8-security §3 steps 1, 3, 4; §4)

On the v0.8 close (94af138). No git, no merge or cherry-pick of `v1x-wave23`: every ported file was
read with `git show v1x-wave23:<path>`. One `pnpm install --no-frozen-lockfile` (four new workspace
members); `--frozen-lockfile` then clean. Every new module is off by default: nothing is bound,
ticked, loaded or queried unless `DeployConfig.hooks`, `DeployConfig.depWatch` (with
`security-update` merged) or a lock pin of `security` names it.

## 1. X-1 baseline (step 1)

`e2e/src/x1-default-install.test.ts` ported from `v1x-wave1`; its snapshot re-recorded on the
94af138 tree before any port (diff vs wave 1: the fixture owner and two onboard golden hashes). It
passes unchanged after the port. `V08_STEP_KINDS`/`V08StepKind`/`isV08StepKind` (api `steps.ts`)
added for it.

## 2. Port (step 3)

- Whole: `packages/webhooks/**`, `packages/script-monitor/**`, `packs/security/**` (engines `>=24.11`).
- `spec/src/pack/addon.ts` and its test, `security` only (`ADD_ON_PACKS = ['security']`). The
  test's lock half needs `resolve/lock.ts` (VS-2's): left out.
- `api/src/triggers.ts` without `CronSchema`, `DeploySchedules*`, `SCHEDULE*`; `LANE_TRIGGERS` and
  `TRG_LANE_TRIGGERS` drop `schedule`. `api/src/script-monitor.ts` whole.
- Hunks: `steps` (`scan` kind, input, output, `scanTurns`, `SCAN_VERDICTS`, `AgentRefSchema`;
  `ScanInput.trigger` is `alert` only), `harness` (`RAISE_STEP_KINDS += scan`, tools, sandbox
  tools), `paths` (`STEP_WRITE_SCOPE.scan = []`), `raise` (`alert` evidence, `ToolEvidenceSchema`,
  `AlertRaiseInputSchema`), `launch` (`alert.raise`), `deploy` (`hooks`, `hook-secret`: the D2
  run/service split for that kind only), `events` (`alert.received`), `export` (nulls,
  `hook_source`/`hook_reason`), `store` (`TriggerStore`, minus the schedule methods), `pack`
  (`loadAddOnPack` types; `kitText`/`stdin` keyed by `V08StepKind`).
- Ripple kept from wave 23: spec and `packs/core` pack layout keyed by `V08StepKind`; executor
  refuses a kind without kit text (`preflight: no-kit-text`); `raise/src/input.ts` `alert` arm;
  `credentials/registry.ts` `runRegistryOf` (`credentials.not-for-runs`).
- Migrations: `20261208000000000_trg.sql` (no `schedules`, no `schedule` arm),
  `20261208000000001_sec.sql` (unchanged).

## 3. Contracts (step 4, §4)

All of §4, with these choices (safer or forward-compatible; one line each):
- DW-1 failed: no `Forge.dependencies` (SBOM). New seam `DependencyScanner` (OSV-Scanner rows) beside
  `AdvisorySource`; `Forge.lockfiles(r, ref)` over `LOCKFILE_TABLE` (api `sre.ts`), depth ≤ 4.
- `SreWakeupSchema` security-update: the new fields are optional (v0.8 log rows still parse);
  `alertNumber` and `ghsaId` nullable; a `malicious` wake-up with a `fixed` version is refused.
- `AdvisoryOrigin` (`forge`|`osv`) named so, not `AdvisorySource` (the seam's name).
- `DigestView.security` optional (absent while the watch is off), as `alerts`.
- `DepWatchStore`, `TriggerStore`, `PagedKeys`: ports of their own, not in `StoreQueries`;
  `openStore` returns `PgStore` (`.triggers`, `.depWatch`, `.pagedKeys`); `ServiceContext.defence?`
  and `ServiceAdapters.defence?` (`DefencePorts`) carry them and the two watch adapters.
- `HookSourceConfig.auth?` (absent: `hmac`) and `caps?` (absent: `HOOK_ALERT_CAPS`);
  `HOOK_BODY_MAX_BYTES` 8 KiB, `ALERT_LEDGER_DAYS` 7, `LOG_RULES_MAX` 10 (decision 78).
- `cooldown-exception`: in the list and the DB; decision 76 applies when VS-3 sets it.
- `startClassOf` takes `securityItem?`; alert runs are `security`; `resumeOrder` ranks `security`
  first and leaves the rest as v0.8 (VS-3 owns the store's claim order and old `alert` rows).
- `NewRun.startClass` required: call sites pass it (accept, retry: `person-accepted`; event runs:
  `background`; test helpers: `person-accepted`). **The store does not write it yet** (VS-3).
- `service/src/config.ts` parses `hooks` as an object (checked in full by webhooks at wiring) and
  `depWatch` strictly. `dataBoundaries.deny`'s subset reason names `api.osv.dev`; `alert` is
  admitted in `apps.*.triggers`; `schedule` stays refused.
- Defence migration: `IS NOT DISTINCT FROM` in the relaxed `work_items_person_plain` and
  `work_items_dep_kind` (a NULL `event_kind` must not pass a CHECK); `cooldown_version` and the
  `dep_*` columns set once by triggers; `depwatch_runs` paths checked against `[A-Za-z0-9._/-]`.

## 4. Stubs wave B must fill

**VS-1 Triggers**
- `store/src/triggers.ts`: every `TriggerStore` method throws `StoreNotBuilt('triggers')`.
- `service/src/triggers/{hooks,alert,verify}.ts`: not created.
- `webhooks/src/config.ts`: still refuses `app`/`lane`, knows no `auth`/`caps`, no token auth.
- `onboard/levels.ts` `triggerAllowed`: `alert` left `REFUSED_APP_TRIGGERS`, but VS-0 keeps it
  refused there (an explicit `alert` line, fail closed); replace it with the hook-source check.
- `spec/src/effective.ts`: no projection of alert sources/lanes.

**VS-2 Pack**
- `store/src/pages.ts`: `PagedKeys.claim` throws `StoreNotBuilt('pages')` (no page is sent).
- `packs/core/kit/scan.md`: absent, so the executor refuses every `scan` step. Its composition rows
  (`spec/src/pack/layout.ts` `PACK_KIT_COMPOSITION`, `packs/core/src/layout.ts` `KIT_COMPOSITION`,
  both keyed by `V08StepKind`, and `CorePack.kitText`'s key type) need a VS-0 request to widen.
- `spec/src/resolve/lock.ts`: the lock does not admit a `security` entry yet (+ the dropped test half).
- `log-triage` agent, skill, goldens; `addon.test.ts` pins the agents to `scanner`, `script-triage`.

**VS-3 Fast lane**
- `store/src/{runs,briefs,launch}.ts`: write `NewRun.startClass` at the four insert sites; claim
  `security` (and old `alert`) first; compute `securityItem` at the call sites.
- `service/src/egress/pm-config.ts`: not created (pnpm exact exemption only; npm and uv none);
  the post-install lockfile check; `runs.cooldown_version`; `cooldown.excepted`; the blocker
  (`gates/automerge.test.ts`'s every-blocker case leaves `cooldown-exception` out until then).

**VS-4 Watch**
- `packages/advisory-osv`: `osvScanner()` and `osvSource()` throw `AdvisoryUnavailable`; pass
  `advisorySourceContract`/`dependencyScannerContract` (`@asf/seams/contract`) on recorded fixtures.
- `forge-github`: `GitHubForge.lockfiles` throws `ForgeError('unavailable')`; `dependencies.ts`,
  the emulator and `forgeContract` cases are not written.
- `store/src/depwatch.ts`: every `DepWatchStore` method throws `StoreNotBuilt('depwatch')`.
- `service/src/watch/**`: not created. `events/fields.ts` maps a null GHSA/alert number to absent;
  `events/poll.ts` passes `startClass: 'background'`. `release/src/sre.ts` sets none of the new
  wake-up fields. `tracker-github/src/mapping.ts` renders no package, `MAL-` or `unknown` yet.

**VS-5 Kit**: `packs/kit/log-watch/**` (validate with `LogRulesSchema`, `LOG_WATCH_ALERT_FIELDS`),
OSV in `packs/kit/compliance/sheet.md`.

**VS-6 Wiring**: build `DefencePorts` from `PgStore` and `advisory-osv` only when configured; the
watch timer (`DEP_WATCH_DEFAULTS.hourUtc`); the hooks route; `AlertRaiseInputSchema` for alert
`scan` steps; `ops/pages.ts` text for `alert.raise`/`security.fix` (falls back to the generic line)
and `OursCountPage` to ours; `DigestView.security`/`alerts`; `factory-admin depwatch`. Scenario
letters: `e2e/src/ce-review-optional.test.ts` already holds a (ce) (decision 75), so §6's (ce)
collides: pick new letters with the owner.

## 5. Checks

Whole-tree `tsc -b`, Biome, `lint:sh`, dependency-cruiser and the licence gate are clean. Tests:
see the final report (api, seams, store, spec, service, webhooks, script-monitor, both packs,
advisory-osv, harness-claude, forge-github, raise, release, tracker-github, mcp, slack, cli; e2e
X-1 and image-compose).
