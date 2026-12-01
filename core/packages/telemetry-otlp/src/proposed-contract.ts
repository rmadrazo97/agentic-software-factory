// Proposed seam delta for v0.4 (plan-v0.4 §5, `packages/seams/src/types.ts`), defined here because
// this package was built ahead of wave A and may not edit `seams`. The coordinator applies the diff
// in `core/.build/requests/ahead-v04-otlp.md`; this file then shrinks to re-exports from
// `@asf/seams`. Every type below is a superset of v0.1's, so an `ExportingTelemetry` is a
// `Telemetry` and passes v0.1's `telemetryContract` unchanged.
import type { EventAttrs, GenAttrs, RunAttrs, StepAttrs, Telemetry } from '@asf/seams';

/** Why `flush` failed: an HTTP status, or no response at all. */
export type ExportFailureStatus = number | 'network' | 'timeout';

/**
 * `flush` rejects with this, and only this. The message holds the status only: never the
 * endpoint, a header or anything the backend sent (telemetry invariant 4, plan inv-37).
 */
export class ExportFailed extends Error {
  readonly status: ExportFailureStatus;
  constructor(status: ExportFailureStatus) {
    super(`OTLP export failed: ${status}`);
    this.name = 'ExportFailed';
    this.status = status;
  }
}

/** Plan §5: v0.4 adds `at` (backdating) and `logId` (derived span ID) to run attributes. */
export interface RunAttrsV4 extends RunAttrs {
  /** When the row was written; the span is backdated to it. Default: the clock's now. */
  at?: Date;
  /** The `run_log` row ID the span is built from; `endRun`'s span ID derives from it. */
  logId?: number;
}

/**
 * The run's fixed columns, which the export mapper joins to each row (plan 3.1 step 2), so every
 * span carries the trace-level allow-list (telemetry: "The service sets these on every span").
 * **Not in plan §5**: proposed here, because `StepAttrs`, `GenAttrs` and `EventAttrs` name the run
 * by ID only and the adapter must not look anything up.
 */
export type RunFields = Omit<RunAttrs, 'outcome' | 'reason'>;

/** Plan §5: `runId` becomes optional (run-less steps: triage, session verify) and `workItemKey` is added. */
export interface StepAttrsV4 extends Omit<StepAttrs, 'runId'> {
  runId?: string;
  workItemKey?: string;
  logId?: number;
  /** Proposed (see `RunFields`). */
  run?: RunFields;
}

/** Plan §5 adds `at` and `logId`. Proposed: `runId` optional like `StepAttrs` (a run-less step's generation). */
export interface GenAttrsV4 extends Omit<GenAttrs, 'runId'> {
  runId?: string;
  at?: Date;
  logId?: number;
  /** Proposed (see `RunFields`). */
  run?: RunFields;
}

/** Plan §5 adds `at` and `logId`. */
export interface EventAttrsV4 extends EventAttrs {
  at?: Date;
  logId?: number;
  /** Proposed: the work-item key of a run-less event (`session.id` on the `factory` trace). */
  workItemKey?: string;
  /** Proposed (see `RunFields`). */
  run?: RunFields;
}

/**
 * Plan §5: `Telemetry` gains `flush`. The five v0.1 calls still never throw; only `flush` rejects,
 * with `ExportFailed`. `rejected` counts spans the backend refused in a partial success plus any
 * the adapter had to drop locally; both are counted in `export.failed`.
 */
export interface ExportingTelemetry extends Telemetry {
  startRun(a: RunAttrsV4): void;
  step(a: StepAttrsV4): void;
  generation(a: GenAttrsV4): void;
  event(a: EventAttrsV4): void;
  endRun(a: RunAttrsV4): void;
  flush(): Promise<{ sent: number; rejected: number }>;
}
