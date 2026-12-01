// The export cursor's failure rules (plan-v0.4 3.1 step 2), as pure logic the export tick drives.
// Ported from `telemetry-otlp/src/cursor.ts` (the ahead package's), which the service may not
// import: only `wiring.ts` imports an adapter (V4-0 note, "Open"). The stored cursor
// (`factory_state.export_cursor`) is the truth; `state.cursor` mirrors it for one tick.
//
// Rules:
// - Success: the cursor moves to the batch's bound. A retry streak ends silently: nothing was lost.
// - Retryable failure (no response, a timeout, 401, 403, 404, 408, 429, 5xx, and any 3xx, which is
//   never followed): nothing moves, and the next attempt backs off, doubling from the tick to 15
//   minutes at most.
// - Any other 4xx can never succeed: the batch is lost, the cursor moves, and the rows are
//   counted, because the run log is the record.
// - Spans rejected in a partial success are lost the same way, under status 200.
// - `export.failed {rows, status}` is written when a streak starts and when its status changes,
//   never per tick. A loss streak that keeps losing writes one more row when it ends, carrying the
//   rows lost since its first row, so the rows of every loss row sum to everything lost.
// - The cursor never moves backwards, and an empty batch (nothing after the cursor, or export
//   off) moves it to the bound so it follows the log.
import { ExportFailed, type ExportFailureStatus, type FlushResult } from '@asf/seams';

/** The export tick's period (plan 3.1 step 2, *ours*). */
export const EXPORT_TICK_MS = 30_000;
export const EXPORT_BACKOFF_MAX_MS = 15 * 60_000;

/** Statuses a later attempt can cure. */
const RETRY_STATUSES = new Set([401, 403, 404, 408, 429]);

export type FailureClass = 'retry' | 'lost';

export function classifyFailure(status: ExportFailureStatus): FailureClass {
  if (status === 'network' || status === 'timeout') return 'retry';
  if (status >= 500 || (status >= 300 && status < 400) || RETRY_STATUSES.has(status)) return 'retry';
  if (status >= 400) return 'lost';
  // A 1xx or a 2xx outside `fetch`'s ok range never reaches here; treat any oddity as retryable.
  return 'retry';
}

/** Delay before attempt `n + 1` after `n` consecutive retryable failures (n >= 1). */
export function backoffMs(failures: number, tickMs = EXPORT_TICK_MS): number {
  if (failures <= 0) return tickMs;
  const ms = tickMs * 2 ** Math.min(failures - 1, 30);
  return Math.min(ms, EXPORT_BACKOFF_MAX_MS);
}

export interface FailureStreak {
  status: ExportFailureStatus;
  class: FailureClass;
  /** Rows (or, under status 200, spans) reported by the streak's `export.failed` rows so far. */
  reported: number;
  /** Rows lost since the streak started (`lost` streaks), or the batch size retried (`retry`). */
  total: number;
}

export interface ExportCursorState {
  /** The highest `run_log` ID handled: exported, or counted as lost. */
  cursor: number;
  streak: FailureStreak | null;
  /** Consecutive retryable failures; drives the backoff. */
  failures: number;
  /** Epoch ms before which a retry is not attempted. */
  notBefore: number;
}

export function initialExportState(cursor: number): ExportCursorState {
  return { cursor, streak: null, failures: 0, notBefore: 0 };
}

export function isDue(state: ExportCursorState, now: Date): boolean {
  return now.getTime() >= state.notBefore;
}

/** What one tick did. `upTo` is the batch's bound: every row in it has an ID at or below it. */
export type TickOutcome =
  /** A log writer was in flight: the bound could not be read (plan 3.1 step 2, commit order). */
  | { kind: 'skipped' }
  /** No row after the cursor, or export is off: the cursor follows the log. */
  | { kind: 'empty'; upTo: number }
  | { kind: 'sent'; upTo: number; rows: number; sent: number; rejected: number }
  | { kind: 'failed'; upTo: number; rows: number; status: ExportFailureStatus };

/** The `export.failed` row data (api `LOG_EVENTS`): counts and codes only. */
export interface ExportFailedRow {
  rows: number;
  status: ExportFailureStatus;
}

export interface TickResult {
  state: ExportCursorState;
  /** `export.failed` rows to write, in order; usually none. */
  log: ExportFailedRow[];
}

/** Closes the current streak: a loss streak reports what it lost after its first row. */
function closeStreak(streak: FailureStreak | null): ExportFailedRow[] {
  if (streak === null || streak.class !== 'lost' || streak.total <= streak.reported) return [];
  return [{ rows: streak.total - streak.reported, status: streak.status }];
}

/** Records a loss of `rows` under `status`, opening or extending a loss streak. */
function lose(
  state: ExportCursorState,
  status: ExportFailureStatus,
  rows: number,
): { streak: FailureStreak; log: ExportFailedRow[] } {
  const cur = state.streak;
  if (cur !== null && cur.class === 'lost' && cur.status === status) {
    return { streak: { ...cur, total: cur.total + rows }, log: [] };
  }
  return {
    streak: { status, class: 'lost', reported: rows, total: rows },
    log: [...closeStreak(cur), { rows, status }],
  };
}

/** Applies one tick's outcome. Pure: `now` and the tick length are the only inputs besides state. */
export function applyTick(
  state: ExportCursorState,
  outcome: TickOutcome,
  now: Date,
  tickMs = EXPORT_TICK_MS,
): TickResult {
  const t = now.getTime();
  const advance = (upTo: number) => Math.max(state.cursor, upTo);
  switch (outcome.kind) {
    case 'skipped':
      return { state: { ...state, notBefore: t + tickMs }, log: [] };
    case 'empty':
      return { state: { ...state, cursor: advance(outcome.upTo), notBefore: t + tickMs }, log: [] };
    case 'sent': {
      const base = { cursor: advance(outcome.upTo), failures: 0, notBefore: t + tickMs };
      if (outcome.rejected > 0) {
        const { streak, log } = lose(state, 200, outcome.rejected);
        return { state: { ...base, streak }, log };
      }
      return { state: { ...base, streak: null }, log: closeStreak(state.streak) };
    }
    case 'failed': {
      if (classifyFailure(outcome.status) === 'lost') {
        const { streak, log } = lose(state, outcome.status, outcome.rows);
        return { state: { cursor: advance(outcome.upTo), streak, failures: 0, notBefore: t + tickMs }, log };
      }
      const failures = state.failures + 1;
      const notBefore = t + backoffMs(failures, tickMs);
      const cur = state.streak;
      if (cur !== null && cur.class === 'retry' && cur.status === outcome.status) {
        return { state: { ...state, streak: { ...cur, total: outcome.rows }, failures, notBefore }, log: [] };
      }
      return {
        state: {
          ...state,
          streak: { status: outcome.status, class: 'retry', reported: outcome.rows, total: outcome.rows },
          failures,
          notBefore,
        },
        log: [...closeStreak(cur), { rows: outcome.rows, status: outcome.status }],
      };
    }
  }
}

/**
 * A status the `export.failed` row can hold (api `ExportFailureStatusSchema`: 100 to 599,
 * `network`, `timeout`). Anything else an adapter might report is a network failure.
 */
export function loggableStatus(status: ExportFailureStatus): ExportFailureStatus {
  if (status === 'network' || status === 'timeout') return status;
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : 'network';
}

/**
 * Runs `flush` and turns its result into an outcome. Never throws: an error that is not
 * `ExportFailed` (a bug) is treated as a network failure, which retries and moves nothing.
 */
export async function flushOutcome(
  flush: () => Promise<FlushResult>,
  batch: { upTo: number; rows: number },
): Promise<TickOutcome> {
  try {
    const { sent, rejected } = await flush();
    return { kind: 'sent', upTo: batch.upTo, rows: batch.rows, sent, rejected };
  } catch (err) {
    const status = err instanceof ExportFailed ? loggableStatus(err.status) : 'network';
    return { kind: 'failed', upTo: batch.upTo, rows: batch.rows, status };
  }
}
