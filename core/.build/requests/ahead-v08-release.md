# Requests from ahead-v08-release (`packages/release`, built ahead for v0.8)

Status: open, for V8-0 (wave A) unless marked otherwise. Every item is already defined locally in
`packages/release/src/proposed-contract.ts` (or the module named), and the package is built and tested
against it. When V8-0 lands, delete `proposed-contract.ts` and import the same names from `@asf/api` /
`@asf/seams`.

## 1. Workspace wiring (coordinator; not V8-0 specific)

- `core/tsconfig.json` references: add `{ "path": "./packages/release" }` (after `packages/api`), so
  `pnpm build` builds it. Not edited here (brief rule 1). `pnpm-lock.yaml` already has the importer.
- `core/OWNERS`: `packages/release/**`. Suggest V8-12 owns it (promotion and the release step), with
  V8-4 (`evaluateSreEvents`, `renderEventBrief`) and V8-10 (`planReplay`, `checkReplayRun`,
  `replayMayStart`, `scoreReplay`) as consumers.
- dependency-cruiser (optional, safer): `release-imports-only-api`: from `^packages/release/` to
  `FIRST_PARTY` with `pathNot: ['^packages/(release|api)/']`. It holds today without the rule.
- The service imports `@asf/release` (V8-4, V8-10): add it to `service/package.json` dependencies
  and its tsconfig references in V8-0, since manifests freeze after wave A.

## 2. `packages/api/src/states.ts`

```ts
export const EVENT_KINDS = ['ci-failure', 'dependency-update', 'security-update'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const LEVELS = ['ship', 'build', 'propose'] as const;
export type Level = (typeof LEVELS)[number];
-export const RUN_TRIGGERS = ['request', 'retry', /* v0.3–v0.7 additions */] as const;
+export const RUN_TRIGGERS = ['request', 'retry', /* v0.3–v0.7 additions */, ...EVENT_KINDS, 'replay'] as const;
```

## 3. `packages/api/src/ids.ts`

```ts
-export const WorkItemKeySchema = z.string().regex(/^ASF-[1-9][0-9]{0,9}$/);
+/** `<keyPrefix>-<n>` (plan-v0.8 3.2); `ASF-n` still parses. Never `#n`. */
+export const WorkItemKeySchema = z.string().regex(/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/);
+/** Every stored actor is an opaque ID (person_ids.opaque_id). */
+export const PersonIdSchema = z.uuid();
```
(`release` uses the name `TrackerKeySchema` locally for the widened form, to avoid shadowing the v0.2 one.)

## 4. `packages/seams/src/types.ts`: return shapes of the new Forge methods

The plan lists `events(repo, since)` and `advisories(repo)` without shapes. Proposed (copy of
`proposed-contract.ts`): `events` returns `(ForgeCheckEvent | ForgePullEvent)[]`, `advisories` returns
`ForgeAdvisory[]`.

```ts
interface ForgeCheckEvent { type: 'check'; repo: Repo; branch: string; headSha: string; checkRunId: number;
  name: string; conclusion: string; completedAt: Date }
interface ForgePullEvent { type: 'pull'; repo: Repo; number: number; authorId: number | null; headSha: string;
  baseBranch: string; headBranch: string; title: string; body: string; changedPaths: readonly string[];
  changedPathsTruncated: boolean; state: 'open' | 'closed' | 'merged' }
interface ForgeAdvisory { repo: Repo; alertNumber: number; ghsaId: string; cveId: string | null; severity: string;
  ecosystem: string; packageName: string; summary: string; description: string;
  state: 'open' | 'dismissed' | 'fixed' | 'auto_dismissed' }
```
Free-text fields stay raw strings on purpose: the adapter does not clean them; `evaluateSreEvents`
compares or validates and never copies them (inv-81). `changedPathsTruncated` must be set when the
forge paginates past its file cap (GitHub: 3000 files), so a dependency PR is never judged on a partial list.
`FakeForge` needs `setEvents`/`setAdvisories` hooks for V8-4 and e2e (bw).

## 5. `packages/api/src/events.ts`

```ts
'patch.stale': z.object({ component: z.enum(['image', 'pack']), ageDays: z.number().int().nonnegative() }).strict(),
'event.item_opened': SreWakeupSchema,   // packages/release/src/sre.ts: fixed fields only, discriminated on kind
```
`SreWakeupSchema` would move to `api` (it depends on `AppNameSchema`, `ShaSchema`, `NEVER_AUTO_MERGE_PATHS`,
all in api already); `release` then re-exports it.

## 6. `packages/api/src/actions.ts`: `replay {runner}` → `ReplayTable`

Output shape as `ReplayTable` in `packages/release/src/replay.ts`: `setId`, `runner`, `incumbent`,
`itemsCompared`, `columns[runner] = { itemsPassed3of3, usdPerPassedRun, usdOnFailedItems,
highestPassedRunUsd, infraFailures }`, `regressions: key[]`, `incomplete: key[]`, `worstCaseUsd`,
`advisory`, `bound`, `recommendation: 'promote' | 'keep' | 'read-regressions'`. Before the runs start
the door should also show the plan's `worstCaseUsd`, `items.length` and `excluded` counts (plan: the
worst-case cost prints first); suggest a `phase: 'planned' | 'scored'` field.

## 7. `RunStepRequest` replay form (plan §5 last line)

`ReplayRun` (in `replay.ts`) is the proposed shape: `workItem: null`, `publish: false`, `raise: false`,
`branch: null` as literal types, plus `grade: { model: null, egress: 'none', fromCommit, addFiles }`.
V8-0 can type the replay form of `RunStepRequest` as `ReplayRun` so the executor cannot be handed a
publishing replay.

## 8. For V8-12 (not a contract change)

- `scripts/promote.sh` should call `promoteToStable` (via `node --input-type=module` on `dist/`), write
  the halted record when `halted` is non-null, and move `stable` only on `ok: true`; release notes take
  `ring0Notes(record)` verbatim.
- `packs/kit/ci/release-mark.mjs` runs in the client's CI with no workspace: bundle `planReleaseMark`
  (it needs only `zod` and three api helpers) or keep a copy with this package's tests run against it.
