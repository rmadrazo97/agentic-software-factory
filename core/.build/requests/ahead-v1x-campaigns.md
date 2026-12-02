# Requests from ahead-v1x-campaigns (v1.x CMP, built ahead)

Package: `core/packages/campaigns` (`@asf/campaigns`), deps `@asf/api`, `zod` (catalog). Nothing else was edited
except `core/pnpm-lock.yaml` (the new importer, from `pnpm install`). For the CMP wave's contracts agent.

## 1. Root `tsconfig.json`: add the project reference
- What: `{ "path": "./packages/campaigns" }` in `core/tsconfig.json` `references` (after `./packages/slack`).
- Why: `pnpm build` (`tsc -b`) builds only referenced projects. Vitest, Biome and dependency-cruiser already pick
  the package up by folder. Until then, build it with `npx tsc -b packages/campaigns`.

## 2. New seam `RecipeRunner` in `@asf/seams` (from `src/proposed-contract.ts`)
```diff
--- a/core/packages/seams/src/types.ts
+++ b/core/packages/seams/src/types.ts
+/** One OpenRewrite recipe, pinned. `module` is Maven `group:artifact`; `version` is exact. */
+export interface RecipeRef { module: string; version: string; recipe: string }
+export interface RecipeRunRequest {
+  app: string;
+  /** A sandbox path, never the host's. */
+  checkoutDir: string;
+  recipes: readonly RecipeRef[];
+  /** `dry-run` reports (planning); `apply` writes one work item's change. Never commits or opens a PR. */
+  mode: 'dry-run' | 'apply';
+  /** Globs the engine may change; null = whole repo (dry-run only). */
+  include: readonly string[] | null;
+  /** Globs it must not change; the guard always adds `.github/code-health/**` and ALWAYS_HUMAN_PATHS. */
+  exclude: readonly string[];
+}
+export interface RecipeChange { path: string; recipe: string; linesAdded: number; linesRemoved: number; deleted: boolean }
+/** Every OpenRewrite module the engine loaded, transitive ones included, with its declared licence. */
+export interface ResolvedModule { module: string; version: string; licence: string }
+export interface RecipeRunResult { changes: RecipeChange[]; resolved: ResolvedModule[] }
+export interface RecipeRunner { readonly name: string; run(request: RecipeRunRequest): Promise<RecipeRunResult> }
```
- Contract suite: move `campaigns/src/testing/recipe-runner-contract.ts` to `seams/src/contract/recipe-runner.ts`
  and export it from `@asf/seams/contract`; move `FakeRecipeRunner` to `seams/src/fakes/`.
- `@asf/campaigns` then imports the types from `@asf/seams` and deletes `src/proposed-contract.ts`'s seam half.
- A real adapter (e.g. `packages/rewrite-openrewrite`) is a separate package added to the `ADAPTERS` list of
  `only-wiring-imports-adapters`; `wiring.ts` always wraps it in `guardRecipeRunner` (decision L2, CMP-2).

## 3. The switch input (no new `DeployConfig` key)
`CampaignSwitchInput { migrateAttached, scanSchedule, approveMerge, ceilingMaxOpenPRs }` is assembled by the
wiring from existing facts: the `migrate` skill on the accepting lane, TRG's `DeployConfig.schedules[<scan lane>]`
(TRG's own contract change), `EffectivePolicy.approveMerge` and `ceilings.maxOpenPRs`. No api change is asked
for; this is a note so the wiring agent builds it rather than a `campaigns:` key (plan call 4).

## 4. Owner call 10 is still open
`planRun(state, slots, mode)` takes `SweepMode = 'several-prs-per-run' | 'one-pr-per-run'`. The first needs the
one service rule (`service/src/gates/sweep.ts`, plan recommendation); the second leaves decision 34 untouched.
The wiring passes whichever the owner picks; no code change either way.
