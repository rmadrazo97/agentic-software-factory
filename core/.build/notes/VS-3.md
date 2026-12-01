# VS-3: security fast lane (plan-v0.8-security §5; inv-85, inv-86)

## Built
- `store/src/runs.ts` `insertRun`: writes `start_class` with the row (the three call sites,
  `acceptBrief`, `acceptEventBrief`, `createRetryRun`, all go through it; the launch's replay insert
  already writes `background`). Refuses `alert` at insert (old rows only). Floors from facts held
  under the insert: trigger `alert`, a `private` item (accepted private raise, `MAL-` finding), or an
  item with an earlier `security`/`alert` run (its retry) give `security`. A floor only raises to
  `security`, which starts past 80% as `person-accepted` does: no gate, level or tier changes.
- Claim order: `security` and old `alert` rows first (oldest first), then `person-accepted` by accept
  time, then the rest by creation. Budget-held runs stay unclaimable. Nothing is preempted.
- `setCooldownVersion` / `cooldownVersionOf`: one version, set once, only on a live `maintenance` run
  of trigger `security-update` on a non-private item; logs `cooldown.excepted {runs}` (app, UTC day).
- `service/src/egress/pm-config.ts`: `cooldownException` (decision table), `packageManagerFiles`
  (`.npmrc`: `ignore-scripts`, `min-release-age=7`, `minimum-release-age=10080`, pnpm's
  `minimum-release-age-exclude[]=<pkg>@<fixed>` only; `uv.toml`: `exclude-newer = "7 days"`),
  `parseLockfile` (pnpm v6/v9 and two-document, npm v2/v3, uv.lock; data only, 20 MiB cap, aliases
  refused) and `checkLockfile` (the control).
- `service/src/run/key-route.ts`: `fastLaneWakeup`, `eventRunStartClass`, `acceptedRunStartClass`.
- `service/src/gates/automerge.ts` `withCooldownException`; `auto-merge.ts`
  `AutoMergeFacts.cooldownVersion?` refuses `report-blocked`.

## Choices (one line each)
- inv-86 vs decision 76: the blocker is written exactly when `cooldown_version` is (A6, scenario cf);
  decision 76 answers call 8 (no blanket blocker on every watch PR), so a watch fix without an
  exception is judged as any other. Note: `dependency-manifest` still blocks every lockfile change,
  so no watch fix auto-merges today; relaxing that would widen a tier: owner call, not done.
- No user file can deny one version (FL-1), so `MAL-` versions are refused by `checkLockfile`
  (`denied`), never by config; `MAL-`/private items never get an exception (store and pm-config both).
- `checkLockfile` checks the versions the run added against the base lockfile; a version already on
  the protected branch was a person's merge. Denied versions fail wherever they are.
- Unknown publish time, unreadable lockfile, rejected entry, or > 1000 additions fail closed.
- `cooldownException` refuses `fixed === version` but does not compare versions: "lowest reviewed
  fix above current" is VS-4's to compute (the wake-up's `fixed`).
- uv gets no `no-build` (would break sdist-only packages): "install scripts off" for Python is not
  expressible without breaking installs; noted for the owner.
- Store `key-route.test.ts` (not VS-3's file) edited test-only: its runs now carry their class from
  insert (`queuedKeyRun(startClass)`), `alert` replaced by `security` where a new run needed it.

## Not done here (requests/VS-3.md)
Store port bindings (VS-0), the event-run class at `poll.ts`/watch (VS-4), writing the files, the
exception and the check in the executor, the blocker in `judgeHead`, the registry publish-time
lookup (new service egress: owner call) (VS-6 / review owner).

## Tests
store: `fast-lane.test.ts` (10, Postgres), store suite 423 green. service: `egress/pm-config.test.ts`
(47: the manager × exception table, 33 cells, and the check), gates (+3), key-route (+3); service
suite green (two files of another agent in flux, green alone).
