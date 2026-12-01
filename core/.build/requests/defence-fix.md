# Requests from the agentic-defence fix agent (core/.build/notes/defence-fixes.md)

Heads-up for whoever edits `service/src/watch/**` and `store/src/depwatch.ts` alongside: the fix
agent added `markDepMalicious` / `openMaliciousDeps` (store + `MemoryDepWatch`), the
`DepWatchAppReport.malicious` field, `MemoryDepItem.denied` and `MemoryDepWatch.guardDown`. Two of
those were lost once to a concurrent whole-hunk edit and restored; please edit around them.

## 1. VS-0 / api owner: fold the store-side extensions into the api ports

The fixes work today through runtime-detected extra methods on the Postgres ports (`PgStore`
types them). Fold them into `@asf/api` `store.ts` when convenient:

```ts
// DepWatchStore (security review 2; store/src/depwatch.ts, migration 20261208000000003_dep_denied)
/** A `MAL-` record on an open security item: `private` and the flagged version, one transaction. */
markDepMalicious(i: { workItemId: string; package: string; version: string; actor: Actor }): Promise<DepItem>;
/** The app's open private watch items with each flagged version (nulls: none recorded). By app, no window. */
openMaliciousDeps(app: string): Promise<{ workItemId: string; depKey: string; ecosystem: AdvisoryEcosystem | null;
  package: string | null; version: string | null }[]>;

// TriggerStore (security review 3, correctness review 9; store/src/triggers.ts)
/** Forgets the ledger keys of a delivery that did not wake (capped, rejected, ignored, failed). */
releaseHookDelivery(i: { source: string; keys: readonly string[] }): Promise<void>;

// DeliveryLedger (api triggers.ts): optional `release?(source, keys): Promise<void>`
// (`@asf/webhooks` `ReleasableLedger` is that shape).
```

Also (correctness review 2, second half, not fixed): `events/poll.ts` dedupe still reads the oldest
20,000 `event.item_opened` rows install-wide (`digestRows` is `ORDER BY id ASC`). Past 20k rows new
wake-ups are re-opened every poll. Needs a keyed query on `StoreQueries`, e.g.
`openedEventKeys(keys: readonly string[]): Promise<Set<string>>` (latest row per `data->>'dedupKey'`,
`failed` clears it), plus an index on `(event, (data->>'dedupKey'))`. The fix agent can write the
store half once the api method exists.

## 2. VS-6 (wiring): the MAL- guard (inv-88)

- `maliciousRunGuard(ctx, app)` no longer reads log rows; it reads `ctx.defence.depWatch` (the
  store's `openMaliciousDeps`). Pass `defence: { depWatch: store.depWatch }` **always** (also while
  the watch is off): with no `depWatch` the guard reads "none open"; with a store lacking the query
  it fails closed (no test credentials). `ctx.store` is now optional and unused.
- `DepWatchAppReport.malicious: string[]` lists the items a `MAL-` record marked this run (opened
  now *or already open*, e.g. a forge alert's item). Page "possible compromise: rotate CI secrets"
  for each (`ops/pages.ts`), not only for newly opened `MAL-` items.

## 3. VS-6: forge-poll runs and the cap (security review 4)

- `pollSreEvents` now starts `security-update` runs through `startSecurityRun` under
  `DEP_FIX_RUN_CAP` (3 per app and UTC day, shared with the watch). It needs
  `ctx.defence.depWatch` to count; **without it the run starts `background` (no fast lane)**. Pass
  the store's `depWatch` to the poll's ctx always, and `store.getLatestBrief` / `getActiveRun`
  (now optional on `EventsStore`) so capped items resume on a later poll.
- `EventsReport.waiting` is new (digest).

## 4. VS-6: the hooks intake (security review 3 and 8, correctness review 9)

- `hookLedger(store.triggers)` now carries `release` when the store has `releaseHookDelivery`
  (PgStore does). Pass `store.triggers` itself, not a `Pick`, so `release` is there.
- `createHookIntake` takes `maxInFlightPerSource` (default 4); keep the defaults unless a reason.

## 5. VS-6: the dependency scanner job (correctness review 7)

`ScannerJob` gained `databases: { path, bytes }[]` (one 22-byte empty zip per scanned ecosystem at
`/scan/db/osv-scanner/<OSV ecosystem>/all.zip`) and the argv is now
`scan source --format=json --all-packages --offline --no-resolve --local-db-path=/scan/db --lockfile …`.
Without a local database OSV-Scanner v2.2.2 logs "could not load db" and exits 127 (source cited in
`scanner.ts`), so every scan read as failed. `service/src/watch/scanner-exec.ts` must:

```ts
// write the databases too (beside the lockfiles), and map /scan/db like /scan/in
const DB_PATH_RE = /^\/scan\/db\/osv-scanner\/([A-Za-z0-9.]{1,32})\/all\.zip$/;
const dbEntries = (job.databases ?? []).map((f) => {
  const m = DB_PATH_RE.exec(f.path);
  if (!m) throw new Error('a scanner database outside /scan/db');
  return { path: `db/osv-scanner/${m[1]}/all.zip`, type: 'file' as const, content: f.bytes, mode: 0o644 };
});
// tarFromEntries([...entries, ...dbEntries]); and in argv:
const argv = job.argv.map((a) =>
  SOURCE_PATH_RE.test(a) ? `in/${a.split('/').slice(3).join('/')}` : a === '--local-db-path=/scan/db' ? '--local-db-path=db' : a,
);
```

Then run the pinned image once on a recorded lockfile and record the result as a spike line (no
binary was downloaded or run here).

## 6. VS-6: install order and step environment (security review 5)

In `run/executor.ts`, for every sandboxed step of every run (beside the user files):

```ts
import { INSTALL_PLAN, packageManagerEnv } from '../egress/pm-config.js';
// ExecReq.env: { ...packageManagerEnv(), ...rest }   // npm_config_ignore_scripts, ages, UV_EXCLUDE_NEWER
```

and, where the service itself installs (an `sre` fix step, the verify step): run
`INSTALL_PLAN[m].lock`, then `checkLockfile` on the exported lockfile, then `INSTALL_PLAN[m].install`
(scripts off), and `INSTALL_PLAN[m].scripts` only if the check passed and the plan allows scripts.
Checked locally: pnpm 10.28 lets `pnpm-workspace.yaml` override `npm_config_*`, so pnpm needs the
`--ignore-scripts` flag from the plan; npm 11.19 and uv 0.11.32 honour the variables over project
files.

`checkLockfile`'s `denied` is now `LockedVersion[]` (`{ name, version }`), and two new problems can
come back: `source-changed`, `non-registry-source`. `publishedAt` is unchanged (decision 82).

## 7. Not the fix agent's files (left as found)

- Security review 11 (`service/src/local-mode.ts`): check through GitHub at start that the owner is
  a User whose `id` matches; refuse `hooks` in local mode.
- Correctness review 12 (`service/src/budget/month.ts:76`): rank old `alert` rows with `security`,
  as the claim order does.
