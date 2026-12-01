# ahead-v0.8-merge: consolidated contract requests for v0.8 wave A (V8-0)

Merge prep of the five v0.8 build-ahead packages onto the v0.7 tree: `tracker-github` (V8-3), `value`,
`heartbeat`, `operator-access`, `release`. Each package's own request file is still the detailed source
(`ahead-v08-tracker.md`, `ahead-v08-value.md`, `ahead-v08-heartbeat.md`, `ahead-v08-operator.md`,
`ahead-v08-release.md`). This file lists what is still open against the v0.7 `api`/`seams`, the name
collisions found, and what the merge already did.

## Merge result

- All five `git am -3` cleanly (only `pnpm-lock.yaml` needed a 3-way merge). Lockfile regenerated;
  `pnpm install --frozen-lockfile` is clean.
- No api/seams drift broke the packages: each `tsc -b` is clean, root `tsc -b` is clean, and the tests pass
  (value 139, operator-access 113, heartbeat 296, release 207, tracker-github 70: 825). Biome and
  dependency-cruiser are clean. No package source was changed.
- Already done here (the root-wiring items in the per-package requests are closed):
  - `core/tsconfig.json` `references` gained the five packages.
  - `.dependency-cruiser.cjs` `ADAPTERS` gained `tracker-github` (it imports only seams, only `wiring.ts`
    imports it).
  - `core/.vitest/json/output.json` (a stray test report committed by the release patch) removed.

## Name collisions with v0.7 `api` (decide before landing)

1. `VERDICTS`: `api/src/steps.ts` already exports `VERDICTS = ['pass','concerns','fail']` (review verdicts)
   and `Verdict`. The value words (`better`/`no better`/`cannot tell`, requested by value 2 and heartbeat 3)
   need another name, e.g. `VALUE_VERDICTS` / `ValueVerdict`.
2. `LEVELS`: `api/src/export.ts` already exports `LEVELS = ['DEFAULT','WARNING','ERROR']` and `Level`.
   Release's `['ship','build','propose']` needs another name, e.g. `RELEASE_LEVELS` / `ReleaseLevel`.
3. `HeartbeatRowSchema` / `HEARTBEAT_NOTES`: v0.4's shapes exist in `api/src/actions.ts`; heartbeat 4 replaces
   the row schema (and adds `HEARTBEAT_ROW_NOTES`). Replace, do not add beside, and retire `HEARTBEAT_NOTES`
   or alias it.
4. `EVENT_KINDS` is defined identically in `tracker-github`, `release` (and as `EVENT_TRIGGERS` in heartbeat):
   one definition in `api/states.ts`, all three re-export it.

## Contract items for V8-0 (still open against the v0.7 tree)

### `api/src/ids.ts`
- `WorkItemKeySchema` widened to `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$` (still `^ASF-…$`) (tracker 2, release 3).
- `PersonIdSchema = z.uuid()` (release 3).

### `api/src/states.ts`
- `EVENT_KINDS = ['ci-failure','dependency-update','security-update']` + `EventKind` (tracker, release, heartbeat).
- `RUN_TRIGGERS` gains `...EVENT_KINDS, 'replay'` (still `['request','retry']`) (release 2).
- Release levels `['ship','build','propose']` (renamed, see collision 2) (release 2).
- Value verdicts `['better','no better','cannot tell']` (renamed, see collision 1) (value 2, heartbeat 3).
- `AUTO_MERGE_BLOCKERS` gains `'no-owner'`, `'non-member'` (heartbeat 3).
- `HEARTBEAT_ROW_STATES`, `HEARTBEAT_ROW_UNITS`, `HEARTBEAT_ROW_NOTES`, `OWNER_ACTIVE_WEEKS = 8` (heartbeat 3).

### `api/src/events.ts` (`LOG_EVENTS`)
- `'operator.access'`: discriminated union `open|close {at,user,service,session}` / `unreadable {at}`, with
  `HOOK_SERVICES`, `ACCESS_USERS`, `MAX_SESSION_PID` (operator 1). Note: `export.ts` `EVENT_LEVELS` already
  lists `operator.access` and `patch.stale`, but `LOG_EVENTS` has neither.
- `'patch.stale' { component: 'image'|'pack', ageDays }` (release 5).
- `'event.item_opened'`: `SreWakeupSchema` moved from `release/src/sre.ts` to api (release 5).
- `'value.note' { app, week, path, prUrl, governing, words[] }` (value 3).
- `'owner.absent' { reason: 'nobody-named'|'inactive' }`; proposed pair `'owner.returned' {}` (heartbeat 5, owner call).

### `api/src/actions.ts`
- `DigestView`: `heartbeat` becomes `AppHeartbeat[]` (per-app block, rows with state/unit/totals/window/before/
  notes, `miss[]`), plus `noOwner?`, `valueNote?`, `operatorSessions` (heartbeat 4, value 4, operator 2).
- `replay {runner}` returns `ReplayTable` (from `release/src/replay.ts`), with a suggested `phase:
  'planned'|'scored'` so the worst-case cost shows before runs start (release 6).
- `RunStepRequest` replay form typed as `ReplayRun` (literal `workItem: null`, `publish: false`, `raise: false`,
  `branch: null`, `grade.egress: 'none'`) (release 7).

### `api/src/store.ts`
- `ownerActivity(since)` → `{ person (opaque), kind: 'merge'|'brief-accept', at }[]` (heartbeat 6).

### `seams/src/types.ts` + `errors.ts`
- `Tracker` seam, `ItemFacts`, `CreateItem` (request | event union), `EventFields`, `AuthorOf`, `TrackerError` +
  `TRACKER_ERROR_CODES`, `keyPrefix`, `url(key)` — move `tracker-github/src/proposed-contract.ts` in unchanged
  (tracker 1). `ItemFacts` is identical in tracker and heartbeat.
- `Forge` gains `codeowners(repo, ref)`, `reviewEvents(repo, pr)` (heartbeat 2), `events(repo, since)` →
  `(ForgeCheckEvent|ForgePullEvent)[]` and `advisories(repo)` → `ForgeAdvisory[]` with `changedPathsTruncated`
  (release 4). `FakeForge` gains `setEvents`/`setAdvisories`.
- `seams/src/contract/tracker.ts` and `seams/src/fakes/tracker.ts` ← the two files in
  `tracker-github/src/testing/` (path change only) (tracker 3).

### `ServiceContext` / service manifests (manifests freeze after wave A)
- `ServiceContext.heartbeat`: the pure module (`Pick<typeof import('@asf/heartbeat'), …>`) (heartbeat 7).
- `service/package.json` + tsconfig references gain `@asf/heartbeat`, `@asf/release`, `@asf/tracker-github`
  (wiring only), `@asf/operator-access`, and `@asf/value` if option (a) below.

## Root wiring still open (coordinator / wave A)

- `.dependency-cruiser.cjs` new rules: `heartbeat-imports-only-api-seams` (heartbeat 1; extend with `value`
  if option (a)); optional `release-imports-only-api` and `operator-access-imports-no-workspace`.
- `core/OWNERS`: `packages/tracker-github/** V8-3 full`, `packages/operator-access/** V8-11`,
  `packages/release/** V8-12`, `packages/heartbeat/**` and `packages/value/**` (V8-5/V8-6).
- `scripts/lint-sh.sh`: shellcheck `packages/operator-access/hook/asf-session-hook` (operator 3).

## Owner calls carried forward (not contract changes)

- Value code location: (a) `heartbeat` depends on `@asf/value` (recommended) or (b) move it into heartbeat (value 5).
- Statistics: in-package TypeScript model vs `statsmodels` (plan call 6 / VA-1) (value 6, heartbeat 8).
- Tracker wiring (V8-1/V8-4): `createGitHubTracker({ appId, privateKey, repo, keyPrefix, label, legacyKeys })`;
  App installation needs `issues: write` on the tracker repo (tracker 7).
- Deploy (V8-11): PAM hook install, `asf-read`/`asf-ops` users, `/run/asf/access.sock`, `socat` (operator 3).
- Release (V8-12): `scripts/promote.sh` calls `promoteToStable`; `release-mark.mjs` bundling (release 8).
