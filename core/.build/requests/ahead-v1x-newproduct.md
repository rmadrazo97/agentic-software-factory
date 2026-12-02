# Request: ahead-v1x-newproduct (new-product pack)

No contract change: the pack imports `@asf/api` (`findHiddenText`, `PackSkill`, and in tests `ALWAYS_HUMAN_PATHS`, `forbiddenClass`) and defines its own `NewProductPack` and `LockLike` types locally.

## Workspace wiring (applied on this branch; keep or reapply at the NPR wave)
```diff
--- core/pnpm-workspace.yaml
   - ../packs/core
+  - ../packs/new-product
--- core/vitest.workspace.ts
   join(coreDir, '..', 'packs', 'core'),
+  join(coreDir, '..', 'packs', 'new-product'),
--- core/tsconfig.json  (references)
+    { "path": "../packs/new-product" }
--- core/package.json
-    "lint": "biome check . ../packs/core && pnpm run lint:sh",
+    "lint": "biome check . ../packs/core ../packs/new-product && pnpm run lint:sh",
-    "lint:fix": "biome check --write . ../packs/core",
+    "lint:fix": "biome check --write . ../packs/core ../packs/new-product",
-    "depcruise": "depcruise --config .dependency-cruiser.cjs packages e2e ../packs/core",
+    "depcruise": "depcruise --config .dependency-cruiser.cjs packages e2e ../packs/core ../packs/new-product",
--- core/.dependency-cruiser.cjs
-const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/core)/';
+const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/(core|new-product))/';
-    exclude: { path: ['^(packages/[^/]+|e2e|\\.\\./packs/core)/(dist|coverage)/'] },
+    exclude: { path: ['^(packages/[^/]+|e2e|\\.\\./packs/(core|new-product))/(dist|coverage)/'] },
```
Plus the new importer in `core/pnpm-lock.yaml`.

## For a person (always-human path)
- `.github/workflows/core.yml`: add `pnpm --filter @asf/pack-new-product lint:pack` beside the core pack's step.

## Owner choice
- Placement: the plan's card says `packs/core/skills/new-product/` (`core:new-product`); this build is a separate pack pinned in the lock (`new-product:new-product`), so a core-pack update cannot switch it on. Pick one; folding it into core drops `pack.ts`'s switch.
