# R8-after-removal: v0.8 review fixes that touch intake, onboarding or the store

From the v0.8 review fix agent (`core/.build/notes/v0.8-fixes.md`). These paths belong to V8-14b's
removal (decision 56) and were left untouched. Apply after V8-14b. Everything referenced below that
lives outside those paths is already in the tree (`service/src/account.ts`, `RunControl.appKilled`,
`ItemRef.trackerKey`, the door authorization in `http.ts`).

Line numbers are as read on 2026-12-01 and may have moved; each hunk names the code it replaces.

## 1. Correctness review 1: a client organisation is the account (request, accept, onboard)

`linkedAccount` / `inLinkedAccount` (`service/src/account.ts`): `deploy.organisation` when set, else the
owner's own account (ID known). `run/checks.ts`, `session/tick.ts`, `gates/ci-check.ts` and `config.ts`
already use it.

`service/src/intake/request.ts` (the installation check, around line 47):

```diff
-  // The repo must be in the owner's own account (decision 47's scope). Unreadable: refuse.
+  // The repo must be in the linked account (decision 47's scope; v0.8: a client organisation). Unreadable: refuse.
   let ownerId: number;
   try {
     ownerId = (await ctx.forge.installation(target.repo)).ownerId;
   } catch {
     ctx.log.warn('intake.request.forge-unavailable', { check: 'installation' });
     throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
   }
-  if (ownerId !== owner.id) {
+  if (!inLinkedAccount(ctx.config, target.repo, ownerId)) {
     throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
       check: 'repo-not-owned',
       rule: 'repo-not-owned',
-      message: "the app's repository is not in the owner's account",
+      message: "the app's repository is not in this install's account",
     });
   }
```
plus `import { inLinkedAccount } from '../account.js';`.

`service/src/intake/accept.ts` (around line 214):

```diff
-  // The repo must still be in the owner's account (decision 47's scope).
+  // The repo must still be in the linked account (decision 47's scope; v0.8: a client organisation).
   let repoOwnerId: number;
   ...
-  if (repoOwnerId !== owner.id) throw await refuse(ctx, caller, item.id, R.repoNotOwned);
+  if (!inLinkedAccount(ctx.config, target.repo, repoOwnerId)) throw await refuse(ctx, caller, item.id, R.repoNotOwned);
```

`service/src/onboard/action.ts` `checkInstalled` (around line 197):

```diff
-  if (ownerId !== deps.config.owner.id) throw await notInstalled(deps, actor);
+  if (!inLinkedAccount(deps.config, repo, ownerId)) throw await notInstalled(deps, actor);
```

`service/src/onboard/repo-facts.ts` (around line 139): pass the account so the CI credential check
accepts an organisation's installation:

```diff
-    const run = await runCiCheck({ forge: deps.forge, repo, owner: deps.owner });
+    const run = await runCiCheck({ forge: deps.forge, repo, owner: deps.owner, account: deps.account });
```
with `account: linkedAccount(config)` added to that module's deps where `owner` is filled.

Regression e2e (add as `core/e2e/src/cc-client-org.test.ts` once the above is in): a `World` whose app
repo and control repo are under an organisation `acme` that is not `OWNER.login`, with
`deployExtra: { organisation: 'acme' }`, levels `{ build: ['@acme/devs'], ship: ['@acme/leads'] }` and a
roster with the owner in `leads`: `request` creates the item, the owner's `accept` queues the run, and the
run reaches its pull request. Today it refuses `repo-not-owned` at request.

## 2. Security review 3 / correctness review 5: triage checks the app kill

`service/src/intake/triage.ts` `triageNext`, in the loop, after `requestApp(config, item.app).ok`:

```diff
     if (!requestApp(config, item.app).ok) continue;
+    // v0.8 (inv-83): a killed app's items wait, untriaged, until `resume` (an unreadable block too).
+    if (ctx.control.appKilled) {
+      let blocked: boolean;
+      try {
+        blocked = await ctx.control.appKilled(item.app);
+      } catch {
+        blocked = true;
+      }
+      if (blocked) continue;
+    }
```

Test (intake): kill `web` through the run module's control (or a stub `appKilled: async () => true`), file
a request, `triageNext` returns null and no step row exists; after `resume`, it triages.

The intake test harness's stub control (`intake/testing/harness.ts`, around line 303) can then gain
`appKilled: async () => false` (optional on `RunControl`, so nothing breaks without it).

## 3. Correctness review 6: forge IDs still written after the rewrite (store)

`store/src/takeover.ts` (around line 58): the `takeover` row's actor is `ownerActor(i.ownerId, 'cli')`
(`owner:<forge id>@cli`) and its data holds `ownerId`. Write the opaque form instead:
`personActor((await personId(t, i.ownerId)).id, 'cli')`, and drop `ownerId` from the row's data (the
`takeover` event schema in api then drops it too). `briefs.accepted_by` and `work_items.requester_id`
are V8-14b's (security review 5).

## 4. Correctness review 7: the tracker key of a mapped Ring 0 item (store)

api `ItemRef` now has `trackerKey?: string | null` ("the tracker's own key when it differs from `key`").
`review/tracker-merged.ts` reads it through `store.itemRef(item.key)` and marks the item under it
(tested with a stub store). The store must fill it: in `store/src/launch.ts`,

```diff
 function toItemRef(r: Row): ItemRef {
   return {
     workItemId: String(r.id),
     key: String(r.key),
     trackerId: r.tracker_id === null || r.tracker_id === undefined ? null : String(r.tracker_id),
+    trackerKey: r.tracker_key === null || r.tracker_key === undefined ? null : String(r.tracker_key),
```
with `tracker_key` added to `REF_COLUMNS`. Then make the field required in api. Postgres test: after
`mapLegacyItem({legacyKey: 'ASF-1', key: 'GH-7', …})`, `itemRef('ASF-1')` answers `trackerKey: 'GH-7'`.

## 5. Security review 4: a dump's digest in `factory_state` (optional hardening)

The restore check now restores only `factory_state.last_dump_name`, and only when the ciphertext's
SHA-256 equals the one the service recorded when it stored the dump (a `dump.stored` log row, so no
schema change was needed). If the owner prefers the digest beside the name, add
`factory_state.last_dump_sha256` to the `last_dump_*` triple and `OpsStatePatch.lastDump.sha256`; the
`dump.stored` row can stay as the audit record.
