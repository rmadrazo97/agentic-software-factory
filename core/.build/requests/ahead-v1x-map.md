# Request ahead-v1x-map: contract deltas for MAP (multi-app fields and cross-app items)

From: build-ahead agent `v1x-map`. Package: `core/packages/multi-app` (`@asf/multi-app`, imports `@asf/api` and zod only). It implements plan-v1.x §4 "MAP" as pure functions against `src/proposed-contract.ts`. Apply at v1.x wave 2's contracts pull request (plan-v1.x §5: the contracts agent owns api, seams, `subset-table.ts`, `context.ts`, migrations, root manifests). Once the shapes below land, `proposed-contract.ts` becomes re-exports and nothing else in the package changes.

Choices of ours are marked *(ours)*, each with its reason. Everything else is onboarding §5 and §6, decision 21, signals "Multi-app", and the spec's "Policy.apps … mounts only the run's own apps plus the apps that list them as readers".

## 0. Where the package goes (coordinator)

- Root `core/tsconfig.json`: add `{ "path": "./packages/multi-app" }`. Lockfile already carries the importer (no new third-party dependency).
- Recommended: keep `@asf/multi-app` as a package. `spec` imports `subset.ts`/`apps.ts`/`readers.ts`, `service` imports the rest; it imports only `api`, so no cycle. It is not an adapter: it loads nothing and does nothing when the three fields are absent (inv-X-1 tests in `mounts.test.ts`, `tier.test.ts`, `check.test.ts`), so it needs no `ADAPTERS` entry and no dynamic import (X-2 is about optional adapters).
- Alternative, if the owner wants the card's paths literally: `mounts.ts` → `service/src/mounts.ts`; `cross-app.ts` → `service/src/items/cross-app.ts`; `scope.ts`, `tier.ts`, `check.ts` → `service/src/multi-app/`; `subset.ts`, `apps.ts`, `readers.ts` → `spec/src/multi-app/` (service already imports spec). Tests move with them unchanged.

## 1. `packages/spec/src/subset-table.ts`: refused → enforced (the switch)

```diff
-  { path: 'factory:spec.apps.*.path', class: 'refused', reason: 'v0.1 checks out whole repos (no monorepo subfolder)' },
-  { path: 'factory:spec.apps.*.environment', class: 'refused', reason: 'v0.1 boots no app environment' },
+  ...MAP_SUBSET_ROWS.filter((r) => r.path.startsWith('factory:')),   // path, environment
@@
-  { path: 'policy:spec.apps.*.readers', class: 'refused', reason: NO_CREDENTIALS },
+  ...MAP_SUBSET_ROWS.filter((r) => r.path.startsWith('policy:')),    // readers
   { path: 'policy:spec.apps.*.credentials', class: 'refused', reason: NO_CREDENTIALS },
```
`MAP_SUBSET_ROWS`, `appPathNarrow`, `appEnvironmentNarrow`, `readersNarrow` are in `multi-app/src/subset.ts`, typed structurally (`SubsetValueLike`, `NarrowingLike`) so they drop into `SubsetRow` unchanged. Narrowings: `path` is a plain relative folder outside `.git`/`.github`/`.factory`/`.claude` (`forbiddenClass`); `environment` is a `devcontainer.json` or `.devcontainer.json`; `readers` is `"*"` alone or `factory.yaml` app names, never the app itself. `NO_CREDENTIALS` keeps its text for `credentials` only (v0.8 moves that row).

Unchanged on purpose: `areas[].apps` (enforced since v0.1); `mergeTiers.autoMerge.apps` (stays `report-only`, inv-43; v0.8 call 9). guardrails already refuses an unknown app name in both.

## 2. `packages/spec/src/guardrails.ts`

```diff
   const unknown = (p, path, app) => { ... };          // existing
   for (const p of inForce) {
     const spec = (p.parsed.value as Policy).spec;
     for (const app of Object.keys(spec.apps ?? {})) unknown(p, ['spec', 'apps', app], app);
+    for (const [app, gate] of Object.entries(spec.apps ?? {})) {
+      (gate.readers ?? []).forEach((r, j) => { if (r !== '*') unknown(p, ['spec', 'apps', app, 'readers', j], r); });
+    }
@@  duplicate check
-    const key = `${app.repo.toLowerCase().replace(/\.git$/, '').replace(/\/$/, '')}\u0000${app.path ?? ''}`;
+    const key = appRootKey(app.repo, app.path);         // `apps/web` and `apps/web/` are one root
```
And one new problem, after the combine (resolve layer): `guardrail.readers-widened` for every entry of `readersWidening(localCombined.apps, combined.apps)` ("app X grants readers Y that no local policy grants"). With §3 below it is empty by construction; it is the MAP-2 check of record.

## 3. `packages/spec/src/combine/table.ts`: `"*"`-aware intersect for readers

```diff
 function appGate(a, b, mode) {
-  const grant = (k: 'readers' | 'credentials') =>
-    mode === 'floor' && a?.[k] === undefined ? undefined : intersect(a?.[k], b?.[k]);
+  const grant = (k: 'readers' | 'credentials') =>
+    mode === 'floor' && a?.[k] === undefined ? undefined
+    : k === 'readers' ? intersectReaders(a?.readers, b?.readers)      // "*" ∩ X = X
+    : intersect(a?.[k], b?.[k]);
```
Why: a literal intersect makes a pack's `["web"]` against a local `["*"]` into `[]` (safe, but it drops a legal narrowing) and two locals `["*"]` and `["web"]` into `[]`. `combineReadersFloor` and `intersectReaders` (`readers.ts`) are table-tested and property-tested never to widen (MAP-2).

## 4. `packages/spec/src/effective.ts` and `packages/api/src/config.ts`

```diff
 export interface EffectivePolicy {
-  apps: Record<string, { triggers: string[] }>;
+  /** v1.x MAP: `readers` after the combine; absent: none (a pack alone can never set it, MAP-2). */
+  apps: Record<string, { triggers: string[]; readers?: string[] }>;
@@
 export interface EffectiveConfig {
-  apps: Record<string, { repo: Repo; triggers?: string[] }>;
+  /** v1.x MAP: `path` (no trailing `/`) and `environment`; absent or null: the repo root, none. */
+  apps: Record<string, { repo: Repo; triggers?: string[]; path?: string | null; environment?: string | null }>;
```
`effective.ts` copies `Factory.apps.<n>.path` (trailing `/` dropped) and `.environment`, and `readers` from the combined Policy. Absent fields stay absent, so every v0.8 snapshot is byte-equal (inv-X-1).

## 5. `packages/api/src/events.ts`

```diff
 export const START_CHECKS = [ ...,
+  /** v1.x MAP: a reader app's protected head could not be read, or more than 8 reader mounts. */
+  'reader-unavailable',
+  /** v1.x MAP: `apps.<n>.environment` missing or denied at the app commit, or the adapter cannot boot it. */
+  'environment-missing',
+  /** v1.x MAP: a cross-app leg's stored plan no longer passes on the current config. */
+  'cross-app-plan',
 ] as const;
 export const PUBLISH_CHECKS = [ ...,
+  /** v1.x MAP: a changed path outside every one of the run's app roots (onboarding §6 "Write"). */
+  'outside-app',
 ] as const;
+export const BRIEF_REFUSAL_CHECKS = [ ..., 'cross-app-plan' ];   // accept of a brief whose crossApp fails checkCrossAppPlan
 export const LOG_EVENTS = { ...,
+  'crossapp.planned': z.object({ legs: z.number().int().min(1).max(6) }).strict(),
+  'crossapp.leg': z.object({ seq: z.number().int().min(1).max(6), phase: z.enum(CROSS_APP_PHASES), state: z.enum(LEG_STATES) }).strict(),
+  'crossapp.flagged': z.object({ flag: z.enum(CROSS_APP_FLAGS) }).strict(),
 };
```
The `run_log.event` code CHECK already admits these names. Reader refusals carry rule codes only (`over-cap`, `unknown-app`, `split-repo`), never a path.

## 6. `packages/api/src/states.ts` and `steps.ts`

```diff
+export const CROSS_APP_PHASES = ['expand', 'migrate', 'contract'] as const;
+export const LEG_STATES = ['planned', 'running', 'open', 'merged', 'closed', 'refused'] as const;   // (ours)
+export const CROSS_APP_FLAGS = ['stalled', 'leg-refused', 'complete-me'] as const;
+export const MAX_CROSS_APP_LEGS = 6;                                                              // (ours)
@@ steps.ts
 export const DraftBriefSchema = z.object({ ...,
+  /** v1.x MAP: the cross-app plan (core:plan's reference). Checked by checkCrossAppPlan at accept. */
+  crossApp: CrossAppPlanSchema.optional(),
 }).strict();
```
`CrossAppPlanSchema` is in `proposed-contract.ts` verbatim (legs 1..6, apps 1..6 DNS labels, phase enum, strict). Because the plan is in the brief, `briefSha256` covers it: the person who accepts approves exactly which apps are written. Absent `crossApp`: today's single-app item, unchanged. `LEG_STATES` *(ours)*: the minimum the scheduler and the stalled rule need. `MAX_CROSS_APP_LEGS = 6` *(ours)*: expand and contract on a provider plus four consumers.

## 7. `packages/seams`

```diff
 // layout.ts
-export const STEP_DIRS = { worktree: 'worktree', harness: 'harness' } as const;
+export const STEP_DIRS = { worktree: 'worktree', harness: 'harness', readers: 'readers' } as const;   // (ours)
+export const READERS_DIR_FROM_CWD = '../readers';
+export const READER_MOUNT_CAPS = { maxReaders: 8, maxTotalBytes: 400 * 1024 * 1024 } as const;      // (ours)
 // types.ts
-  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void>;
+  /** `readOnly` (v1.x MAP): the files and folders under destRel end not writable by the run user. */
+  putFiles(h: SandboxHandle, tar: Readable, destRel: string, o?: { readOnly?: boolean }): Promise<void>;
+  // SandboxSpec gains `environment?: string` (repo path of the devcontainer.json); an adapter that
+  // cannot boot it throws SandboxRefused('environment-unsupported') → start check environment-missing.
 // contract/sandbox.ts: one case: a readOnly put under `readers/x` cannot be written by exec, and
 //   getFiles('worktree') never contains it.
 // v0.8 Tracker (contract/tracker.ts, FakeTracker, tracker-github):
+  ItemFacts.crossApp: boolean;                               // label `factory:cross-app` present (ours)
+  setCrossApp(key: string): Promise<void>;                   // adds the label; idempotent; never removes
   // still no complete(): the service never completes (inv-73); the trackerContract gains
   // "setCrossApp then facts() reads crossApp: true".
```
`readers/` sits beside `worktree/`, never in it *(ours)*: nothing there can be published, and it is no parent of the harness's cwd, so no harness loads instructions from it. A reader mount also drops harness configs, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.override.md` and nested `.git`, and `dataBoundaries.deny` (`readerEntryPath`); `AGENTS.md` and `context/` stay (onboarding §7: that is what the shared reader is for).

## 8. Migration `store/migrations/<merge date>_map.sql` (the module's one migration)

```sql
-- Up Migration
-- v1.x MAP: cross-app items. Empty until a brief with crossApp is accepted (inv-X-1).
CREATE TABLE cross_app_legs (
  work_item_id uuid NOT NULL REFERENCES work_items (id),
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 6),
  phase text NOT NULL CHECK (phase IN ('expand', 'migrate', 'contract')),
  apps text[] NOT NULL CHECK (cardinality(apps) BETWEEN 1 AND 6),
  repo_owner text NOT NULL CHECK (repo_owner ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$'),
  repo_name text NOT NULL CHECK (repo_name ~ '^[A-Za-z0-9._-]{1,100}$'),
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned', 'running', 'open', 'merged', 'closed', 'refused')),
  run_id uuid NULL REFERENCES runs (id),
  pr_number integer NULL CHECK (pr_number > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, seq)
);
CREATE UNIQUE INDEX cross_app_legs_repo_phase
  ON cross_app_legs (work_item_id, lower(repo_owner), lower(repo_name), phase);

-- A merged leg stays merged (onboarding §6: "merged ones stay"; nothing is auto-reverted).
CREATE FUNCTION cross_app_legs_merged_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state = 'merged' AND NEW.state <> 'merged' THEN
    RAISE EXCEPTION 'cross_app_legs: a merged leg is final';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cross_app_legs_merged_final BEFORE UPDATE ON cross_app_legs
  FOR EACH ROW EXECUTE FUNCTION cross_app_legs_merged_final();
REVOKE ALL ON FUNCTION cross_app_legs_merged_final() FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cross_app_legs TO asf_service;   -- no DELETE

-- One live run per leg instead of per item: a cross-app item runs its legs side by side.
ALTER TABLE runs ADD COLUMN cross_app_leg smallint NULL CHECK (cross_app_leg BETWEEN 1 AND 6);
DROP INDEX runs_one_live_per_item;
CREATE UNIQUE INDEX runs_one_live_per_item ON runs (work_item_id, coalesce(cross_app_leg, 0))
  WHERE state IN ('queued', 'running', 'waiting');
```
Store port (`api/store.ts`): `insertLegs(itemId, legs, actor)` (writes `crossapp.planned`), `moveLeg(itemId, seq, {state, runId?, prNumber?}, actor)` (writes `crossapp.leg` in the same transaction), `legs(itemId)`. `Run` gains `crossAppLeg: number | null`. For an ordinary item `cross_app_leg` is NULL and the index is the old one (coalesce 0).

## 9. Service wiring (wave 2's MAP agent and wiring agent)

| Where | Call |
|---|---|
| start-up (`main.ts`) | `checkMultiApp(config, localApps)`; any problem refuses start with `formatMapProblem` lines (`MAP: <code> (app <name>)`), inv-X-4 |
| `publish/checkout.ts` | `checkoutTar(..., include?: (path) => boolean)`: pass `ownCheckoutIncludes(config, plan, p)` after the existing deny/submodule/symlink rules |
| `run/executor.ts` before `create` | `planMounts(config, runApps)`; refusal → its `check`; each reader: tar of its protected head through `readerEntryPath`, `putFiles(h, tar, mount.dest, { readOnly: true })`, total within `READER_MOUNT_CAPS`; failure → `reader-unavailable` |
| `run/checks.ts` | `environment-missing` (file absent or denied at the app commit); a leg's `legStillValid` → `cross-app-plan` |
| `publish/publisher.ts` after `forbidden-path` | `outsideAppHits(config, repo, runApps, changed)` non-empty → `outside-app` |
| `gates/gates.ts` | `chooseAppTier({ ...input, repo, runApps }, chooseTier)`; the auto-merge report adds `autoMergeCoversApps` |
| `intake/accept` | brief with `crossApp`: `checkCrossAppPlan(brief.crossApp, { config, itemApp, trigger })` → refuse `cross-app-plan`; else `insertLegs` and `trackerActions(...)` (`setCrossApp`) |
| `items/cross-app.ts` (new) on every leg event (run end, PR open, merge, close) | `moveLeg`; `legsToStart` → claim runs with `cross_app_leg`; `nextItemState` → item move; `crossAppStatus` flags → needs-you rows; `trackerActions` → `setMerged` when the last leg merges; `crossAppComment` on every leg PR |
| `packs/kit/ci/release-mark.mjs` (v0.8) | mirror `releaseMarkAction`: `crossApp` → comment "released in `<app>@<version>`" while open or merged, never complete |

Comment dedupe: today's stamp is `(purpose, run, head)`; a leg-state change at the same head must post again. Proposal: purpose `cross-app` and dedupe on the whole stamped body (`ownComments` holds the exact text), or extend `CommentStamp` with an optional `state` digest. Either keeps "service values only".

## 10. `packs/core/skills/plan/references/cross-app.md` (new; text for the pack agent)

> # Cross-app changes
> Use this when one request needs changes in more than one repo. Write one plan for the item, as `crossApp.legs` in the brief. A person accepts the brief, and with it the list of apps that will be changed.
>
> - One leg is one repo and one phase. Put two apps of one repo in the same leg.
> - Phases: **expand** (the provider adds the new thing beside the old), **migrate** (each consumer moves to it), **contract** (the provider removes the old thing). Each pull request must work with what is merged before it.
> - A contract leg needs an expand leg on the same repo. A change every consumer can take at once needs only migrate legs.
> - At most 6 legs. Name only apps whose triggers allow the request.
> - Contracts between apps (Pact, OpenAPI diff) are the client's own CI checks. Do not invent one.
> - The factory opens a later phase only when every earlier pull request is merged. It never merges, reverts or completes: if a pull request is closed, the item waits for a person.

## Invariants as built (tests in `core/packages/multi-app/src`)

- **MAP-1** (`readers.test.ts`, `mounts.test.ts`): reader table over the multi-app example; 300 random grant tables checked pair by pair; the step folder (own checkout plus every mount) for each app holds its apps and its granted readers only; same-repo apps excluded unless they grant; denied, harness-config, `CLAUDE.md` and nested `.git` never in a mount.
- **MAP-2** (`readers.test.ts`, `check.test.ts`): floor table; 2,000 random local/pack chains never widen; `readersWidening` flags pack-only grants; start-up refuses them (`readers-widened`).
- **MAP-3** (`cross-app.test.ts`): tracker writes over every leg-state pair are only `set-cross-app`/`set-merged`; release step comments, never completes, a cross-app key; item never `failed`/`cancelled` from legs; every computed move is in `ITEM_TRANSITIONS`; comment is a fixed template (no hidden text, no closing keyword before a reference, ASCII only, throws on non-service values); a closed leg stalls the item and opens nothing.
- **E-MAP-a** (`cross-app.test.ts`): one item, api (expand, `area-cap` → full review) then web (migrate, approve-merge), each mounted, scoped and tiered on its own; tracker Merged at the end; release step comments.
- **inv-X-1**: fields absent → checkout identical, no mounts, tier input passed through untouched (spy), `outside-app` never fires, `multiAppOn` false, `checkMultiApp` empty.
- **inv-X-3**: a readers grant only a pack made fails start-up.
- **inv-X-4**: `checkMultiApp` names `MAP`, the code and the app for each misconfiguration.
