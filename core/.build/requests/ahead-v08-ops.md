# Request ahead-v08-ops: contract deltas for V8-11 Operations (infrastructure half), apply at V8-0

From: build-ahead agent `v08-ops`. Built: `packages/dump-s3` (new), `deploy/**`, `Dockerfile`, `compose.yaml`,
`compose.build.yaml` (new). Left to wave B: `service/src/ops/**`, `service/src/health.ts`, `admin.ts`'s commands.
Everything below is defined and tested in `packages/dump-s3/src/proposed-contract.ts`; once V8-0 lands it, that file
becomes re-exports. Additions beyond plan §5 are marked **(new)** with the reason.

## 1. `packages/seams/src/types.ts`, `errors.ts` (plan §5 verbatim, plus errors)

```diff
+export interface DumpStore {
+  put(name: string, data: Readable): Promise<void>;          // never overwrites: `exists`
+  latest(): Promise<{ name: string; at: Date } | null>;      // storage's time, ties by name
+  get(name: string): Promise<Readable>;                      // still encrypted; unknown: `not-found`
+}
+export const DUMP_STORE_ERRORS = ['refused', 'exists', 'not-found', 'denied', 'unavailable'] as const;
+export const DUMP_REFUSALS = ['name', 'empty', 'not-age', 'age-recipient', 'too-large', 'source'] as const;
+export class DumpStoreError extends Error { code: DumpStoreErrorCode; reason: DumpRefusal | string }
```

**(new) pure helpers in seams** (the service may not import an adapter, and `ops/**` needs them):
`DUMP_NAME_RE`, `isDumpName`, `dumpName(at)` (`asf-20261201T023000Z.dump.age`), `AGE_MAGIC`,
`AGE_IDENTITY_MARK` (`AGE-SECRET-KEY-1`), `AGE_RECIPIENT_RE`, `AGE_HEADER_MAX`, `checkAgeHeader(bytes)`.
Why: inv-82's storage half is enforced at the seam, not trusted to the caller. A store refuses (before any byte leaves)
anything that is not a binary `age` v1 file whose every stanza is X25519 (or grease). `scrypt` is refused because the
host would hold the passphrase; SSH and plugin recipients because `DeployConfig.dump` cannot name them (thin: a client
with a YubiKey recipient is a named need).

## 2. `packages/seams/src/contract/small.ts`, `fakes/`

- `dumpStoreContract(name, make)`: written, `packages/dump-s3/src/testing/dump-store-contract.ts` (9 cases; env
  `{ store, received(), largeSize?, cleanup? }`). It imports fixtures from `testing/fixtures.ts` (`ageFile`,
  `scryptAgeFile`, `sshAgeFile`, `armoredAge`, `clearDump`, `clearSqlDump`, `streamOf`, `failingStream`, `readAll`):
  move them with it.
- `FakeDumpStore`: written, `packages/dump-s3/src/testing/fake-dump-store.ts` (same checks, `received`, `down`).

## 3. `packages/api/src/config.ts`: `DeployConfig.dump`

```diff
 export interface DeployConfig {
+  /** Null: no dump configured, so no restore check can pass and only `session` starts. */
+  dump: DeployDumpConfig | null;
```
`DeployDumpConfigSchema` (strict): `{ adapter: 's3', bucket, prefix, region, endpoint?: https origin only,
recipients: age1…[1..4], at: 'HH:MM' UTC }`. No identity, key, token or secret field; any string holding
`AGE-SECRET-KEY-1` is refused (inv-82 "DeployConfig has no field for an age identity": tested on the field list).

## 4. `packages/api/src/states.ts`, `events.ts`, migration

- Reason `install-incomplete` (plan §5 already).
- `install.restore_checked` data: `{ ok, dump: name | null, tables, mismatched, failure: null | 'no-dump' |
  'identity' | 'decrypt' | 'restore' | 'counts' | 'store-unavailable' | 'store-denied' }`, `ok` exactly when
  `failure` is null. Codes and numbers only.
- **(new)** `factory_state` also gains `last_dump_name text NULL` and `last_dump_counts jsonb NULL` (table → rows,
  counted in the dump's own snapshot). Why: plan 3.1 "compares row counts", and the live database has moved on since
  the dump; only counts taken in the same snapshot can be compared exactly (`compareRowCounts`).

## 5. What the service half (wave B, V8-11) builds on this

- `ops/dump.ts`, nightly at `dump.at` in the loop and as `factory-admin dump [--if-older-hours N]`:
  `BEGIN ISOLATION LEVEL REPEATABLE READ` + `pg_export_snapshot()`, count rows per table in it,
  `pg_dump --format=custom --no-owner --snapshot=<id>` piped through `age -r <each recipient>` straight into
  `dumpStore.put(dumpName(now), …)`; then `last_dump_at`, `last_dump_name`, `last_dump_counts`. Nothing touches disk.
- `ops/restore.ts`, `factory-admin restore --check --identity -`: the identity is read from stdin into memory and
  handed to `age -d -i /dev/fd/3` on a pipe (never a file; `install.sh --restore-check` pipes it through
  `docker compose exec -T`). `latest()` → `get()` → `age -d` → `pg_restore --no-owner` into a scratch database
  `asf_restore_check` on the same server (created, compared, dropped) → `compareRowCounts(last_dump_counts, restored)`
  when the names match, else `failure: 'counts'` → one `install.restore_checked` row; `restore_checked_at` on ok.
  Exit 0 only on ok.
- Run start: `installGate(lane, restore_checked_at)` → `install-incomplete` for every lane but `session`.
- `health.ts`: `OpsHealth { lastDumpAgeHours, restoreCheckAgeHours }` via `ageHours`.
- `ops/access.ts`: listen on `/run/asf/access/access.sock` in the container (host `/run/asf-access/access.sock`,
  mounted into `service` only), parse with `@asf/operator-access`'s `parseHookLine`.
- `wiring.ts`: `s3DumpStore({ bucket, prefix, region, endpoint })` from `DeployConfig.dump`; no credential argument
  (the instance role through IMDSv2).
- `factory-admin` is `/usr/local/bin/factory-admin` → `node …/packages/service/dist/admin.js` (Dockerfile).

## 6. Files outside the package (coordinator)

- `core/tsconfig.json`: add `{ "path": "./packages/dump-s3" }` (it builds alone with `tsc -b packages/dump-s3`).
- `core/.dependency-cruiser.cjs`: `ADAPTERS` gains `dump-s3` (edited, brief rule 2).
- `core/scripts/lint-sh.sh`: `deploy/` added to the find (edited; WP-0a file, one line).
- `core/scripts/image-build.sh`: builds with `-f compose.yaml -f compose.build.yaml`, tags `asf-service:local`
  (edited: the build moved out of compose.yaml so a host never builds).
- `core/e2e/src/image-compose.test.ts` (inv-57, edited) and `core/e2e/src/deploy-kit.test.ts` (new): in V8-14's
  folder because that is where the v0.6 structural test lives; neither needs Postgres or Docker.
- `core/OWNERS`: `packages/dump-s3/**`, `deploy/**`, `compose.build.yaml` → V8-11 (full review).
- `core/README.md` line 920 (V8-14): `ASF_SERVICE_IMAGE=asf-service:local docker compose -f core/compose.yaml up -d`
  after `scripts/image-build.sh`; a client host uses `deploy/install.sh`.
- `@asf/operator-access` (ahead branch `worktree-agent-a0f71fd696ed26aa5`): the hook now lives in
  `deploy/hook/asf-session-hook` (socket `/run/asf-access/access.sock`); drop its reference copy. Its request asked
  `deploy/` to create OS users `asf-read`/`asf-ops`: **not done**, plan 3.1 and inv-84 say `install.sh` adds no user;
  owner call (spike OP-1): the client creates them, or the grant's own feature does.

## 7. For the client's checklist (V8-12 or V8-11's wave B)

Bucket and role, created by the client: the role allows `s3:PutObject`, `s3:GetObject` on
`arn:aws:s3:::<bucket>/<prefix>/*` and `s3:ListBucket` on the bucket with `s3:prefix` = `<prefix>/*`; nothing else
(no delete, no abort). A lifecycle rule `AbortIncompleteMultipartUpload` after 1 day cleans an upload a failed night
left. IMDSv2 required; the service uses the host network, so hop limit 1 suffices.
