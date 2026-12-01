# ahead-v05-health: requests (for v0.5 wave A, V5-0)

Package `packages/code-health` (`@asf/code-health`), built ahead in its own worktree. Its contract
pieces live in `src/proposed-contract.ts` until V5-0 moves them. After the move, that file becomes
re-exports from `@asf/api` and nothing else in the package changes.

## 1. `packages/api/src/states.ts` (plan-v0.5 §5)
```ts
export const CODE_HEALTH_STATUS = 'code-health' as const;
export const DIFF_COVERAGE_STATUS = 'diff-coverage' as const;
export const AUTO_MERGE_MODE = 'report-only' as const;          // no setter, no config (inv-43)
export const ITEM_ORIGINS = ['person', 'agent'] as const;
export type ItemOrigin = (typeof ITEM_ORIGINS)[number];
export const AUTO_MERGE_BLOCKERS = [
  'no-auto-merge-tier', 'not-approve-merge', 'app-not-listed', 'path-outside', 'too-many-lines',
  'required-status-missing', 'required-status-not-green', 'verify-not-pass', 'coverage-unknown',
  'coverage-red', 'dependency-manifest', 'agent-raised', 'not-a-run', 'diff-truncated', 'data-unavailable',
] as const;   // the order is the order autoMergeReport lists them in
export type AutoMergeBlocker = (typeof AUTO_MERGE_BLOCKERS)[number];
```

## 2. `packages/api/src/paths.ts`
```ts
/** Manifests and lockfiles: `dependency-manifest` blocks always (no update triggers exist yet). */
export const DEPENDENCY_MANIFEST_PATHS: readonly string[] = NEVER_AUTO_MERGE_PATHS['dependency-manifest'];
```
The plan says v0.1's never-auto-merge list leaves manifests out. **The list as built includes
them** (`NEVER_AUTO_MERGE_PATHS['dependency-manifest']`), so today a manifest change is already
`full-review` from the tier. Using the same array means the two cannot drift. The blocker is
reported whatever the tier says, so it still holds if a later rung moves manifests out of the
list for the update triggers.

## 3. `packages/api/src/config.ts`
```ts
export interface EffectivePolicy { /* … */
  /** Null: no autoMerge block. `apps: null` = omitted = every app (spec §mergeTiers). */
  autoMerge: { apps: string[] | null; paths: string[]; maxLines: number; require: string[] } | null;
}
```
`autoMergeReport` only reads `config.policy.autoMerge`, through a structural type, so it already
accepts today's `EffectiveConfig` once the field is added.

## 4. `packages/service/src/context.ts`
As in plan §5: `interface AutoMergeReport { would: boolean; blockers: AutoMergeBlocker[] }` and
`Gates.autoMergeReport(i)`. V5-7 can implement it as a direct pass-through to `autoMergeReport`
from `@asf/code-health` (a `Pr` is structurally an `AutoMergePr`). The input
fields are as the plan lists them. `pr` and `checks` may be `null` (unreadable), as in the tier
function. `null` adds `data-unavailable`.

## 5. Workspace wiring (outside this package, so not done here)
- `core/tsconfig.json`: add `{ "path": "./packages/code-health" }` so the root `tsc -b` builds it.
  Vitest, Biome and dependency-cruiser already pick it up. `pnpm-lock.yaml` has its importer entry.
- `packages/service/package.json` + `tsconfig.json` reference: add `@asf/code-health` if V5-7 imports it.
- V5-10 (`packs/core/templates/ci/code-health/`): `compare.mjs` = a bundle of
  `@asf/code-health/ratchet` (`src/ratchet/main.ts`). It uses Node built-ins only, and a test
  enforces that. `workflow.yml` calls
  `node .github/code-health/compare.mjs --base ${{ github.event.pull_request.base.sha }} --head ${{ github.event.pull_request.head.sha }} --biome <pinned bin> --jscpd <pinned bin>`.
  The checkout needs the full history (`fetch-depth: 0`), or there is no merge base and the job is red.
  The job's config lives in `.github/code-health/`: `ratchet.json` (`{"version":1,"tools":[{"id":"biome","version":"2.6.9"},{"id":"biome-suppressions"},{"id":"jscpd","version":"5.4.3","reportOnly":true}]}`), `biome.json` and `.jscpd.json`.
- No dependency-cruiser rule names this package. The existing rules cover it.

## Status (V5-0, 2026-12-01)
- §1 applied: `api/src/states.ts`. §2 applied: `api/src/paths.ts` (`DEPENDENCY_MANIFEST_PATHS` is the
  very `NEVER_AUTO_MERGE_PATHS['dependency-manifest']` array; the plan's premise is recorded as an
  amendment in `.build/notes/V5-0.md`). §3 applied, as an optional field (`autoMerge?: … | null`,
  absent reads as null); `automerge.ts`'s input type now takes the optional field. §4 applied:
  `context.ts` `AutoMergeReport`, `AutoMergeReportInput`, `Gates.autoMergeReport` (V5-7 builds it;
  a fail-closed placeholder until then). §5: root `tsconfig.json` and `service` (dependency and
  reference) done; `proposed-contract.ts` now re-exports from `@asf/api` (two service mirrors kept).
