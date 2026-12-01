# V8-OC1 (v0.8 wave C owner): R8-after-removal and decisions 60 to 63

Round 11 of `docs/decisions/README.md` (60, 61, 62, 63) and `core/.build/requests/R8-after-removal.md`.
Paths are under `core/packages/` unless they say otherwise. V8-OC2 (budgets record-only) ran at the same
time; its paths were not edited here (the replay tests' 80% case was split to follow its decision 59).

## R8-after-removal

| § | What | Where, and the test |
|---|---|---|
| 1 | A client organisation is the account at `request`, `accept`, `onboard` and the onboarding CI credential check | `service/src/intake/request.ts`, `intake/accept.ts`, `onboard/action.ts` (`inLinkedAccount`); `onboard/repo-facts.ts` + `onboard/control.ts` take `account`, `wiring.ts` passes `linkedAccount(config)`. The `installation-owner` fix text names the install's account. **Regression e2e** `e2e/src/cc-client-org.test.ts` (scenario cc): app, control and tracker repos under `acme` (installation owner = the org's ID), `deploy.organisation: acme`, levels by `@acme` teams; `request` creates, the owner's `accept` queues, the run reaches its pull request. Checked failing with the old `request.ts` check (refused `repo-not-owned`). Second case: without `deploy.organisation` the service refuses to start (`not-owner-repo`). Unit: `onboard/action.test.ts` org case. e2e `World` gained `repoOwner` and `trackerRepo` |
| 2 | Triage checks the app kill | `intake/triage.ts` (`ctx.control.appKilled`, an unreadable block skips too); intake harness stub `killedApps`; `intake/intake.test.ts` "R8 §2" |
| 3 | Takeover marker actor | `store/src/takeover.ts`: actor `person:<owner opaque>@cli`, data `{expiresAt}` only; `findTakeover` looks the opaque ID up (none: null). api `session.takeover` schema drops `ownerId`. `store/src/takeover.test.ts` |
| 4 | `ItemRef.trackerKey` filled | `store/src/launch.ts` (`REF_COLUMNS`, `toItemRef`); api field required; `items/testing/memory.ts`. `store/src/launch.test.ts` (mapped Ring 0 item answers `trackerKey: 'GH-301'`) |
| 5 | Dump digest in `factory_state` | Not done (optional; the `dump.stored` row stays the record) |

## Decision 60: default levels from repository writers

- api `RepoPermission` (`admin|write|read|none`, GitHub's `permission` field), `isRepoWriter`; seams
  `Forge.permission(repo, userId)` (an unknown user is `none`, any failure throws).
- `FakeForge.permission` (`setPermission`; unscripted, the installation owner is admin; `failReads('permission')`).
- `forge-github`: `GET /user/{id}` for the login, then `GET /repos/{o}/{r}/collaborators/{login}/permission`
  with the repo's read token; the answer's `user.id` must be the ID asked (a renamed login never
  answers for someone else); off-shape answers throw. Emulator routes + `setPermission`. Tests:
  `forge-github/src/v08.test.ts` "permission", and a `forgeContract` case (`arrangePermission`) run on the
  fake and on the emulator.
- Policy schema: `hostTeam` accepts `writers` (the control repository's writers). `spec/src/v08.test.ts`.
- `service/src/people`: `parseHostTeam('writers')`, `levelFromFacts` (roster and/or writer), the roster
  is read only when `'*'` or a team is named, the permission only when `writers` is. Without `levels`
  (`builtIn`, was `ownerOnly`): the configured owner Ship with no forge read; control-repo writers
  Build; readers Propose; anyone else a non-member; a permission read that fails is `unreadable`
  (refused at the door, the run waits at a step). `main.ts` passes `builtIn` and `writersRepo: controlRepo`.
- Callers: `accept` uses `people.authorize` whenever a config is applied (so a writer may accept;
  the owner's accept actor is now the opaque `person:<uuid>@cli`); `levelGate`/the worker's level
  re-read and `belowShip` apply without `levels` too (an item with no opaque requester that is the
  configured owner's still goes, as v0.7). The start checks' `owner-mismatch` stays for no `levels`.
- Tests: `people/people.test.ts` (two new blocks), `run/control-v08.test.ts` (re-read without levels;
  the owner's run with the permission read down; a writer's run waits while it is down, then goes).
  Test harnesses (`run/testing/env.ts`, `intake/testing/harness.ts`, `review/testing/context.ts`) use
  the real `createPeople` as `main.ts` wires it.

## Decision 61: replay grades with the locked pack's detect and baseline

- `replay/grader.ts`: puts `detect` and `baseline` (from `CorePack.onboardScripts`, `replayScriptsOf`) in
  `replay-kit/` beside the worktree, commits the graded tree (`PREPARE_SCRIPT`), then
  `GRADE_SCRIPT`: `detect`, `baseline install build test-1`, state in `../replay-state`, output
  thrown away; test phase 0 → `passed`, non-zero/timeout → `failed`, no test command or a script that
  could not run → `infra`. No network (the plan's `egress: none` literal), so an install that needs
  one fails and the tests run on what the tree and image hold.
- Removed: the test command source (`ReplayWiring.testCommand`, `ReplayAppFacts.testCommand`), the
  `no-test-command` refusal and exclusion. An item of an app no longer configured is excluded
  `unknown-app` (api `ServiceExclusion`, store check, CLI fixture).
- `replay/module.ts` reads the scripts from the locked pack (no lock: the run is `infra`).
- Tests: `replay/replay.test.ts` (detect finds no command → infra; the grader's two execs), the replay
  world's app has a `Makefile` (`.PHONY: test`); e2e (bx) runs with the app's own `make test` and
  checks six `passed`.

## Decision 63: the service records the offered release

- `service/src/ops/offer.ts`: `readOfferedImage(forge, controlRepo)`: the newest open, non-draft pull
  request whose only changed file is `factory-release.yaml`; its head's file read from the mirror;
  the offer is the `image: …:stable@sha256:<64 hex>` digest. The ops tick reads it hourly
  (`OpsDeps.offer`, wired in `main.ts`) and records a new offer with the day it was first seen;
  an unchanged one keeps its day; none open leaves the last offer.
- `patchStaleOf` takes the running release and digest (`runningDigest`, `ASF_SERVICE_IMAGE`); a digest
  offer is matched against the digest.
- Store: migration `20261207000000003_offered_image.sql` widens the `last_offered_release` CHECK to a
  release name or `sha256:<64 hex>`; `setOpsState` the same; `/healthz` shows either. Migration test
  counts +1. README's Ring 0 order skips 002 and 003 on the first pass (the order is checked).
- `factory-admin release-offered` is removed (nothing else needed it).
- Tests: `ops/dump-restore.test.ts` (digest match; the bot PR read on `FakeForge`; the tick records once
  and `patch.stale` fires 14 days on), `store/src/launch.test.ts`; e2e (bz) opens the bot's PR,
  checks the recorded offer and `/healthz`, then `patch.stale` and both pages 15 days on.

## Decision 62: operator access

- Confirmed: nothing creates an OS user for operator access. `deploy/install.sh` adds no user or key
  (header now names the cloud-managed 30-minute pass). The only `useradd`s are the image's
  `asf-envoy` (the proxy's uid inside the image) and `vm/provision.sh` (the PoC Lima runner VM on the
  owner's machine, decision 55), neither operator access.
- README §9.8 (operator access, offered releases, people, replay, owner calls made) and
  `packs/kit/checklist.md` §6 describe the pass and the `pam_exec` hook. e2e (cb) logs in as `ubuntu`
  (the image's own user): class `other`, one digest line, the login never stored.
- Open: `@asf/operator-access`'s AWS grant documents still push the one-minute key for `asf-read` /
  `asf-ops` (`OPERATOR_OS_USERS`), users nothing creates now; with decision 62 the grant should name
  the image's own login user (or the cloud tool's), and the hook's `operator-read`/`operator-write`
  classes then never occur (every session is `other`, still listed). Left for the spike OP-1 owner.

## Choices (one line each)

1. "Everyone Propose" without `levels` = anyone who can read the control repository (an unknown person is a non-member: fail closed).
2. The writers' repository is the control repository (who can write there can change the Policy anyway).
3. A `writers` entry does not need organisation membership (an outside collaborator who writes is a writer); `'*'` and teams still do.
4. The MCP door still serves non-owners only while `levels` is set (decision 57's door); the CLI door (`factory login`) serves writers without it.
5. Replay runs `baseline` once (`test-1`), not three times: a grade, not a flakiness survey.
6. The offer day is the first day the service saw the pull request (hourly read), not the forge's creation time (the seam has none).
7. A pull request offers only if it changes `factory-release.yaml` alone (one move per pull request, renovate.json); author and branch name are not trusted.

## Not mine, seen while running

- `service/src/review/merge-site.test.ts` / `review/auto-merge.test.ts` had type errors from another
  agent's concurrent auto-merge work during this pass; gone at the final `tsc -b`.

## Verification (Node 24, Postgres 16 via `scripts/dev-pg.sh`)

| Step | Result |
|---|---|
| `tsc -b` whole tree, Biome (`. ../packs/core ../packs/kit`), dependency-cruiser (1101 modules), licence gate, `lint-sh` | clean |
| `pnpm test` (every project, e2e default route) | 7670 passed, 4 failed: two migration-order tests and an api schema test updated for this pass's changes (green after), and `main.test.ts` door.auth counting under load (green alone with the whole file: 426/426 with store + api) |
| e2e `ASF_E2E_ROUTE=seat` | 138 passed, 1 skipped (56 files) |
| kit `node --test` | 87 passed, 1 skipped |
