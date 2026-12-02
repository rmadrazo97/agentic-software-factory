# Request: ahead-v1x-shadowing (v1.x wave 3, SHD)

Package built ahead: `core/packages/shadowing` (`@asf/shadowing`). For the coordinator at v1.x wave 3, wave A.

## 1. Redactor contract (shared with PRS)
`packages/shadowing/src/proposed-contract.ts` defines the one-method seam PRS names. Proposed home: `api` (not `seams`), because a local tool on the person's machine and the doors import `api` only; `seams` re-exports it as it does `mask`.

```diff
+// packages/api/src/redactor.ts
+/** Redacts one text locally before any model sees it. May throw or time out; callers then use
+ *  the built-in mask. Callers always apply the mask after it too (PRS-1). Never sends text off
+ *  the machine except over loopback/Unix socket to its own process. */
+export interface Redactor {
+  readonly name: string;
+  redact(text: string): Promise<string>;
+}
--- packages/api/src/index.ts
+export * from './redactor.js';
--- packages/seams/src/index.ts (if PRS keeps the seam there)
+export type { Redactor } from '@asf/api';
```
Then `shadowing/src/proposed-contract.ts` becomes `export type { Redactor } from '@asf/api';`. PRS's contract suite (`seams/src/contract/redactor.ts`) should cover: returns a string, never returns the input unredacted on error, mask still applied by caller.

## 2. Workspace wiring (files outside the package, not edited here)
- `core/tsconfig.json`: add `{ "path": "./packages/shadowing" }` to `references` (root `tsc -b` does not build it yet; `tsc -b packages/shadowing` does).
- `core/OWNERS`: `packages/shadowing/**` → the SHD module agent.
- `pnpm-lock.yaml`: the importer entry for `packages/shadowing` was added by `pnpm install` in the worktree (deps `@asf/api`, `zod` from the catalog; dev `@types/node`, `typescript`, `vitest`). No new third-party package.

## 3. dependency-cruiser (optional, recommended)
```js
{
  name: 'shadowing-imports-only-api',
  comment: 'The local shadowing prep imports api only (no seams, service, store or door).',
  severity: 'error',
  from: { path: '^packages/shadowing/' },
  to: { path: FIRST_PARTY, pathNot: ['^packages/(shadowing|api)/'] },
},
{
  name: 'nothing-imports-shadowing-but-cli',
  comment: 'Off by default: only the CLI (a later `factory shadow` / prep.sh entry) may load it.',
  severity: 'error',
  from: { pathNot: ['^packages/(shadowing|cli)/'] },
  to: { path: '^packages/shadowing/' },
},
```
If the CLI gets it, the `cli-imports-api-spec-launcher` rule needs `shadowing` in its allow list.

## 4. Plan path note
Plan v1.x SHD names `packs/core/skills/shadow/{SKILL.md,scripts/prep.sh}`. This package is the typed core that `prep.sh` would call (a thin `bin` or a `factory shadow prep|pick|clean` subcommand). Neither the skill text nor the script entry point was written here (pack and CLI are other owners).
