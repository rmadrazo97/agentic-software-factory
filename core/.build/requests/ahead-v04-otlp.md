# Requests from ahead-v04-otlp (`packages/telemetry-otlp`, built ahead of v0.4 wave A)

For V4-0 (plan-v0.4 §5). The package compiles today against v0.1 seams by defining the deltas
locally in `packages/telemetry-otlp/src/proposed-contract.ts`; once these land, that file becomes
re-exports from `@asf/seams` and `allow-list.ts` / `ids.ts` become re-exports from `@asf/api`.

## 1. `packages/seams/src/types.ts`: the Telemetry delta of §5, plus three fields §5 lacks
- Why the extras: every span must carry the trace-level allow-list (telemetry: "on every span"),
  but `StepAttrs`, `GenAttrs`, `EventAttrs` name the run by ID only and the adapter must not look
  anything up. The mapper already joins the run's fixed columns (3.1 step 2), so it passes them as
  `run`. `GenAttrs.runId` goes optional like `StepAttrs.runId` (a run-less step's generation, §13
  call 10). `EventAttrs.workItemKey` gives a run-less event its `session.id`.
```diff
 export interface RunAttrs {
   ...
   outcome?: 'done' | 'failed' | 'cancelled';
   reason?: string;
+  /** When the row was written; the span is backdated to it. Default: the clock's now. */
+  at?: Date;
+  /** The `run_log` row the span is built from (derived span ID, plan 3.1 step 3). */
+  logId?: number;
 }
+
+/** The run's fixed columns, joined by the export mapper to every row of the run. */
+export type RunFields = Omit<RunAttrs, 'outcome' | 'reason' | 'at' | 'logId'>;

 export interface StepAttrs {
-  runId: string;
+  /** Absent for a run-less step (triage, session verify): it goes on the day's `factory` trace. */
+  runId?: string;
+  workItemKey?: string;
   stepId: string;
   ...
   commitsExported: number;
+  logId?: number;
+  run?: RunFields;
 }

 export interface GenAttrs {
-  runId: string;
+  runId?: string;
   stepId: string;
   ...
+  at?: Date;
+  logId?: number;
+  run?: RunFields;
 }

 export interface EventAttrs {
   ...
   extras?: Record<string, string | number | boolean>;
+  at?: Date;
+  logId?: number;
+  /** A run-less event's work item (`session.id` on the `factory` trace). */
+  workItemKey?: string;
+  run?: RunFields;
 }

 export interface Telemetry {
   startRun(a: RunAttrs): void;
   step(a: StepAttrs): void;
   generation(a: GenAttrs): void;
   event(a: EventAttrs): void;
   endRun(a: RunAttrs): void;
+  /** Sends what the five calls buffered. Rejects with `ExportFailed` only; the five never throw. */
+  flush(): Promise<{ sent: number; rejected: number }>;
 }
```
`StepAttrs.runId` and `GenAttrs.runId` going optional breaks readers of `RecordingTelemetry.calls`
that treat them as `string`: V4-0's stub sweep.

## 2. `packages/seams/src/errors.ts`: `ExportFailed`
```ts
export type ExportFailureStatus = number | 'network' | 'timeout';
/** `Telemetry.flush` rejects with this only. The message holds the status, never the endpoint, a header or the response. */
export class ExportFailed extends Error {
  override readonly name = 'ExportFailed';
  constructor(readonly status: ExportFailureStatus) {
    super(`OTLP export failed: ${status}`);
  }
}
```

## 3. `packages/seams/src/telemetry.ts` and `fakes/telemetry.ts`
```diff
 export const noopTelemetry: Telemetry = {
   ...
   endRun: () => {},
+  flush: async () => ({ sent: 0, rejected: 0 }),
 };
```
`RecordingTelemetry`: add `flushes = 0` and `async flush() { this.flushes += 1; return { sent: 0, rejected: 0 }; }`
(V4-6 may want `failNextFlush(status)`: throw `new ExportFailed(status)` once).

## 4. `packages/api/src/export.ts` (new): move `telemetry-otlp/src/allow-list.ts` and `ids.ts` there
- Exactly as written (they import only `STEP_KINDS` and `node:crypto`), exporting
  `ATTRIBUTE_ALLOW_LIST`, `RESOURCE_ALLOW_LIST`, `EVENT_LEVELS`, `eventLevel`, `OBSERVATION_TYPES`,
  `LEVELS`, `EXTRA_CLASSES`, `traceIdFor`, `spanIdFor`, `factoryTraceId`, `factoryRootSpanId`;
  `seams` re-exports them for the adapter. `ids.ts` uses `node:crypto`; api already runs on Node.
- **Tighten while moving (recommended):** `factory.reason`, `.decision`, `.check`, `.gate`,
  `.tier`, `.scope`, `.signal` are the `code` class today (a shape check), which a lowercase login
  also matches. In `api` they can be enums built from `RUN_REASONS`, `START_CHECKS`,
  `PUBLISH_CHECKS`, `TIERS`, the `merge.decision` checks and the `request.refused` checks. The
  person keys (`user.id`, `actor`, `acceptor`, `operator`) are UUID-only already.
- `EXPORT_MAP` (V4-0) should name telemetry event names from `TELEMETRY_EVENTS`; an unknown name
  makes the adapter drop the span and count it.

## 5. `packages/seams/src/fakes/otlp-collector.ts`, `contract/small.ts`, and the `protobufjs` dependency
- Move `telemetry-otlp/src/testing/{otlp-collector,otlp-proto}.ts` to `seams/src/fakes/` and
  export `OtlpCollector`, `decodeTraceRequest`, `encodeTraceRequest`, `CollectorReply`,
  `CollectedSpan` from `@asf/seams/fakes`.
- Move `telemetry-otlp/src/testing/contract.ts` (`telemetryExportContract`, `emitOneRun`,
  `CONTRACT_RUN`) into `seams/src/contract/small.ts`, beside v0.1's `telemetryContract`, which
  stays as is. It imports `ATTRIBUTE_ALLOW_LIST`/`RESOURCE_ALLOW_LIST`/`checkValue` (move
  `checkValue` from `guard.ts` to `api/src/export.ts` with the list) and `spanIdFor`/`traceIdFor`.
- `seams/package.json`: `"protobufjs": "catalog:"` under `dependencies` (plan §5: a regular one).
  Then `telemetry-otlp` drops its `protobufjs` dev dependency.

## 6. Root files (V4-0's list in §4)
- Already in this branch: catalog pins `"@opentelemetry/otlp-transformer": 0.301.2` (Apache-2.0)
  and `protobufjs: 8.8.1` (BSD-3-Clause) in `pnpm-workspace.yaml`; the lockfile; and
  `telemetry-otlp` added to `ADAPTERS` in `.dependency-cruiser.cjs` (checked with a planted
  `api` import). The lockfile also re-keys `vitest@5.1.2` with the `@opentelemetry/api@1.10.0`
  peer pnpm auto-installs for the serializer: regenerate rather than hand-merge.
- Not done (outside this folder): `tsconfig.json` reference `{ "path": "./packages/telemetry-otlp" }`;
  `OWNERS` line `packages/telemetry-otlp/**  V4-2  full`. `vitest.workspace.ts` picks the package
  up by itself.
- The serializer's input type needs no extra declared package: the adapter derives it with
  `Parameters<typeof ProtobufTraceSerializer.serializeRequest>` (S4 note for §5's "if its input type needs").

## Status (V4-0, wave A, 2026-12-01)
1. **Applied** in `seams/src/types.ts` as filed (`at`, `logId`, `RunFields`, optional `runId` on
   `StepAttrs`/`GenAttrs`, `workItemKey`, `run`), plus `FlushResult`. `proposed-contract.ts` is now
   aliases of the seam types.
2. **Applied** (`seams/src/errors.ts`, `ExportFailed`, `ExportFailureStatus`).
3. **Applied** (`noopTelemetry.flush`; `RecordingTelemetry` has `flush`, `flushes`, `flushed`,
   `failNextFlush(status)`, `rejectNext(n)`, `throwOnCall()`).
4. **Applied, tightened** (`api/src/export.ts`): every code field is an enum built from api lists
   (`gate`, `check`, `tier`, `scope`, `signal`, `decision`, `reason`, `requested`, `available`,
   `lane`, `trigger`, `harness`; `class` and `cap` are empty until their rung); `agent` needs the
   `:`; `model` admits `@` only before an 8-digit date; person keys are the UUID class
   (`PERSON_ATTRIBUTE_KEYS`). `step_kind` and span names no longer admit `session`. `EXPORT_MAP`
   names `TELEMETRY_EVENTS` and `exportRuleFor` applies it. The package re-exports through seams.
5. **Applied** (`seams/src/fakes/otlp-collector.ts`, `otlp-proto.ts`; the collector's types in
   `seams/src/otlp-collected.ts` so `contract/small.ts` imports no fake; `telemetryExportContract`,
   `emitOneRun`, `CONTRACT_RUN` from `@asf/seams/contract`; `protobufjs` a seams dependency).
   `telemetry-otlp/src/testing/` is gone.
6. **Applied** (`tsconfig.json` reference, `OWNERS` line `packages/telemetry-otlp/** V4-2 full`,
   lockfile regenerated with `pnpm install`).
