# VS-3 requests (fast lane: class at insert, cooldown exception, blocker)

VS-3 built the pure pieces and the store functions inside its paths. These wire them in.

## 1. VS-0 (api `store.ts`, `records.ts`; store `queries.ts`, `rows.ts`)

The store functions exist in `store/src/runs.ts`; bind them on `StoreQueries`:

```ts
// api store.ts, StoreQueries
/** inv-86: the one excepted version, set once, before the sandbox files name it; logs `cooldown.excepted {runs}`.
 *  Refused (StoreConflictError 'state') unless a live `maintenance` run of trigger `security-update` on a non-private item. */
setCooldownVersion(i: { runId: string; version: string; actor: Actor }): Promise<{ written: boolean; runs: number }>;
/** `runs.cooldown_version`; null: none. */
cooldownVersion(runId: string): Promise<string | null>;
```

```ts
// store queries.ts
setCooldownVersion: (i) => runs.setCooldownVersion(db, i),
cooldownVersion: (runId) => runs.cooldownVersionOf(db, runId),
```

Optional, nicer for the pull request: `Run.cooldownVersion?: string | null` (rows.ts `RUN_COLUMNS` += `r.cooldown_version`).

## 2. VS-4 (`events/poll.ts` `startEventRun`, `service/src/watch/**`)

Pass the class at insert instead of `'background'`:

```ts
import { eventRunStartClass } from '../run/key-route.js';
// ...
startClass: eventRunStartClass(w),   // `security` for critical, high and MAL-; else `background`
```

The store already raises a `private` item's run (a `MAL-` finding) to `security`, whatever is
passed; `critical`/`high` need this line. The brief should say, when `cooldownException` refuses
(`egress/pm-config.ts`, reason code), that there is no exception: the run proposes a mitigation or
stops (npm and uv: the fix waits 7 days or a person installs it).

## 3. VS-6 (`run/executor.ts`, `wiring.ts`) and the review owner (`review/verify.ts`, `review/auto-merge.ts`)

a. **Files, every sandboxed step of every run.** `packageManagerFiles(exception)` (`egress/pm-config.ts`)
   gives paths relative to the sandbox user's `HOME` (`.npmrc`, `.config/uv/uv.toml`). Write them
   with `Sandbox.putFiles(h, tarFromFiles(files), <HOME relative to the step folder>)`; the e2b VM's
   `HOME` is `/home/asf` and its step root `/home/asf/step`, the PoC VM's is the user's. If an adapter
   cannot place them under `HOME`, a `STEP_DIRS` entry plus `npm_config_userconfig` / `UV_CONFIG_FILE`
   in the step env is the alternative (seams, VS-0).

b. **The exception, sre runs of `security-update` items only.** Before the first step:
   `cooldownException({ run, item, wakeup, manager, malOnFixed })` with `wakeup` the item's
   `event.item_opened` fields, `manager` = `managerOfLockfile` of the lockfile that locks the package
   (fixed table), `malOnFixed` = `AdvisorySource.query([{ row: package@fixed }])` has a `malicious` hit
   (null when OSV is down: no exception). On `ok`, call `store.setCooldownVersion` **first**; only
   when it resolves, write the files with the exception (else write them without it).

c. **The post-install check (the control).** After the step, before publish: for each exported
   lockfile with `managerOfLockfile(path) !== null`, `checkLockfile({ manager, base: the file at the
   run's app commit (null if absent), head, excepted: { package, version: cooldown_version } | null,
   denied: (package, version) of the app's open `MAL-` items, publishedAt, now })`. Not `ok` refuses
   the publish (a `publish.refused` check code needs adding in api: VS-0). `publishedAt` reads the
   version's publish time from the registry (npm packument `time`, PyPI `upload_time`): that is new
   service egress to the registry hosts, an owner call (or read uv.lock's `upload-time`).

d. **The blocker.** `judgeHead` (`review/verify.ts`): for a run pull request,
   `withCooldownException(report, await ctx.store.cooldownVersion(runId))` after `joinReports`
   (from `gates/index.ts`). `review/auto-merge.ts`: set `AutoMergeFacts.cooldownVersion` from the
   same read (refuses `report-blocked`). The pull request shows the version's publish time and
   `would auto-merge: no (cooldown-exception)` (scenario cf).

## 4. Coordinator (`intake/accept.ts`, `run/actions.ts`; optional)

`acceptedRunStartClass(trigger, item)` (`run/key-route.ts`) gives `security` for an accepted private
item. The store applies the same floor at insert, and a retry of a `security` item stays `security`,
so this is tidiness, not a gap. `run/index.ts` may re-export `fastLaneWakeup`,
`eventRunStartClass`, `acceptedRunStartClass`.
