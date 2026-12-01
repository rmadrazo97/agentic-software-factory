# Request ahead-v08-onboard: contract deltas and wiring for V8-7 onboarding (apply at v0.8 wave A, V8-0; wiring at wave B)

From: build-ahead agent `v08-onboard`. Owns `core/packages/service/src/onboard/**` and `packs/core/**`. The module implements against `onboard/proposed-contract.ts`; once §1 to §3 land in `@asf/api`, that file becomes a re-export of the same names (nothing else in the module changes). No seams or store change is needed: the acknowledgement rides on the accepted estimate (§6), CODEOWNERS and workflows are read from the mirror, required checks from `branchRules`.

## 1. `packages/api/src/steps.ts`

```diff
+/** v0.8 3.5: the smoke boot of the baseline (`level` prints it). Absent reads as `none`: level 3 fails closed. */
+export const SMOKE_RESULTS = ['passed', 'failed', 'none'] as const;
+export type SmokeResult = (typeof SMOKE_RESULTS)[number];
 export const OnboardReportSchema = z
   .object({
     level: z.union([z.literal(1), z.literal(2)]),          // the sandbox part only; 3 and 4 are the service's
     ...
     agentsMd: z.array(...).max(STEP_LIMITS.agentsMdFilesMax),
+    smoke: z.enum(SMOKE_RESULTS).optional(),
   })
   .strict();
```

`OnboardInputSchema` gains `history` (the aggregates, or null when `dataBoundaries.history: none`):

```diff
+export const AggregatePathSchema = z.string().min(1).max(STEP_LIMITS.reportedPath).regex(/^[A-Za-z0-9._@+-]+(\/[A-Za-z0-9._@+-]+)*$/);
+export const HISTORY_LIMITS = { ... };            // verbatim from proposed-contract.ts
+export const HISTORY_NOT_COMPUTED = ['review-wait', 'pr-open-to-merge', 'deployment-frequency', 'change-lead-time', 'change-fail-rate'] as const;
+export const HistoryAggregatesSchema = z.object({ ... }).strict();   // verbatim from proposed-contract.ts
+export type HistoryAggregates = z.infer<typeof HistoryAggregatesSchema>;
 export const OnboardInputSchema = z
-  .object({ kind: z.literal('onboard'), app: AppNameSchema, repo: RepoSchema, scriptsDir: z.string().min(1).max(200) })
+  .object({
+    kind: z.literal('onboard'), app: AppNameSchema, repo: RepoSchema, scriptsDir: z.string().min(1).max(200),
+    history: HistoryAggregatesSchema.nullable(),
+  })
   .strict();
```

`ONBOARD_LEVELS` stays `[1, 2]` (the report's). Add beside it:

```diff
+export const ONBOARD_LEVELS_V08 = [1, 2, 3, 4] as const;          // name it ONBOARD_ASSESSED_LEVELS if preferred
+export type OnboardLevelV08 = (typeof ONBOARD_LEVELS_V08)[number];
+export const LEVEL_CHECKS = ['secret-scan', 'sandbox', 'deny-build', 'no-failing-tests', 'smoke-boot',
+  'ci-on-every-pr', 'codeowners', 'ci-credential-check', 'required-contract-check'] as const;
+export type LevelCheck = (typeof LEVEL_CHECKS)[number];
```

## 2. `packages/api/src/states.ts`

V8-0 already adds `EVENT_KINDS` (§5). Add, next to it:

```diff
+/** Onboarding may propose these in `Policy.apps.<name>.triggers` (`session` is always allowed). */
+export const ONBOARD_TRIGGERS = ['request', ...EVENT_KINDS] as const;
+/** Onboarding §4's level-3 triggers v0.8 still refuses (plan §2 call 3). */
+export const REFUSED_APP_TRIGGERS = ['backlog', 'schedule', 'alert'] as const;
+export const LEVEL_TRIGGERS: Readonly<Record<OnboardLevelV08, readonly (typeof ONBOARD_TRIGGERS)[number][]>> = {
+  1: [], 2: ['request'], 3: ['request', ...EVENT_KINDS], 4: ['request', ...EVENT_KINDS],
+};
```

## 3. `packages/api/src/config.ts` and `pack.ts`

```diff
+export const HISTORY_MODES = ['none', 'aggregates'] as const;     // `full` stays refused by the subset (V8-2)
+export type HistoryMode = (typeof HISTORY_MODES)[number];
 export interface EffectivePolicy {
   ...
   deny: string[];
+  /** v0.8 3.5: `deny` is the same list as the field above (kept, so nothing that reads `deny` moves). */
+  dataBoundaries: { deny: string[]; history: HistoryMode };
 }
 export interface OnboardingRender {
   ...
-  level: OnboardLevel;
+  /** v0.8: the service's assessed level (1 to 4); `report.level` stays the sandbox's 1 or 2. */
+  level: OnboardLevelV08;
 }
```

```diff
 // pack.ts
 export interface CorePack {
-  readonly agents: { readonly implementer: PackAgent };
+  /** v0.8 3.6: `sre`, the maintenance lane's card (`agents/sre.md`). Optional until every pinned pack ships it. */
+  readonly agents: { readonly implementer: PackAgent; readonly sre?: PackAgent };
```

(`@asf/pack-core`'s `composeCorePack` already sets `agents.sre`; spec's `loadPack` should read `agents/sre.md` into it the same way, V8-2. Today `loadPack` accepts the file and ignores it: `packs/core` loads green.)

## 4. `packages/spec` (V8-2)

- `renderOnboarding`: accept `level` 1 to 4; keep refusing when `report.level` differs from `min(level, 2)` (it is the sandbox's part); render `apps.<app>.triggers` as `LEVEL_TRIGGERS[level]`; the report shows the level and that level 4 only makes the app eligible for `mergeTiers.autoMerge.apps`. Until then a level above 2 is refused by the render (`onboard.level-mismatch`), so the publisher fails closed (`render`).
- The subset table: `apps.*.triggers` admits `ONBOARD_TRIGGERS` (and `session`), refuses `REFUSED_APP_TRIGGERS`; `dataBoundaries.history` admits `none`, `aggregates`; `full` refused.

## 5. `packages/service/src` wiring (wave B; not in the onboard module's ownership)

`wiring.ts`: turn the v0.8 publisher on.

```diff
       controlPublisher: hasMethods<ControlPublisher>(
         factoryOf(
           onboard,
           E.onboard.factory,
           E.onboard.path,
-        )({ config: c.config, store: c.store, forge: c.forge, factory: c.factory, spec: c.spec, log: c.log }),
+        )({
+          config: c.config, store: c.store, forge: c.forge, factory: c.factory, spec: c.spec, log: c.log,
+          v08: { store: c.store, forge: c.forge, owner: c.config.owner, now: () => c.clock.now() },
+        }),
```

`run/worker.ts` `onboardStep` (V8-9 owns `run/**`): the history gate and the aggregates before any model call.

```diff
+import { onboardStepFacts } from '../onboard/gate.js';
 ...
     const scope = [...STEP_WRITE_SCOPE.onboard];
     const commit = startCommit(run);
+    // v0.8 (onboarding §3): before any model call, the history scan must be clean or acknowledged
+    // by the accepted estimate; step 3's aggregates are the step's input (never history itself).
+    const facts = await onboardStepFacts(
+      { forge: ctx.forge, store: ctx.store, now: () => ctx.clock.now() },
+      { run, repo: c.repo, config: c.config },
+    );
+    if (!facts.ok) {
+      await failRun(ctx, run.id, 'checks');
+      return;
+    }
     const input: OnboardInput = {
       kind: 'onboard',
       app: run.app,
       repo: c.repo,
       scriptsDir: `${KIT_DIR_FROM_CWD}/${ONBOARD_KIT_DIR}`,
+      history: facts.history,
     };
```

The worker's report parsing needs no textual change: once §1 lands `OnboardReportSchema` keeps `smoke`. One line follows in `onboard/report.ts` (ours, with §1): `checkReport`'s masked copy keeps `smoke`, so the report stored for a redo (lifecycle M3) renders the same level.

`e2e/src/af-ag-onboarding.test.ts` (af): the control pull request now holds the step-5 drafts too.

```diff
     expect([...control.files].sort()).toEqual(
-      ['.factory/factory.yaml', '.factory/policies/local.yaml', onboardingReportPath('shop')].sort(),
+      ['.factory/factory.yaml', '.factory/policies/local.yaml', onboardingReportPath('shop'),
+       'HANDOVER.md', '.factory/skills/conventions/SKILL.md', '.factory/skills/verify-shop/SKILL.md'].sort(),
     );
```

## 6. Acknowledgement (no new action, store method or wait kind) *(ours)*

Onboarding §3: history findings "block the PR until acknowledged". The `onboard` action scans history (every blob ever added, before any model call) and writes the result into the estimate brief: findings listed by rule, path and commit in `intent`, and one fixed acceptance line `History secret scan: N likely secret(s) in M commit(s); fingerprint <sha256>. Accepting acknowledges them: rotate them first.` Accepting that brief (CLI, the owner; bound by the brief's sha256) is the acknowledgement. The run's pre-step gate and the publisher rescan at the run's start commit and require the same fingerprint (`history-unacknowledged` otherwise, run reason `checks`). A secret in the current tree stays a hard refusal (v0.3 M1). If V8-0 prefers an explicit `onboard-ack` action, the fingerprint and `ackState` are reusable as is.

## 7. Pack follow-up once §1 lands (ours, `packs/core`)

`detect` adds a `smoke` line (a `smoke` script in `package.json`, a `smoke:` Makefile target), `baseline` a `smoke` phase run once under the same timeout, and `level` prints `"smoke": "passed" | "failed" | "none"`. Held back now because `OnboardReportSchema` is strict: a pack emitting it would fail every v0.7 onboarding.
