// The export tick (plan-v0.4 3.1 step 2; invariants 29 to 32). Every span is built from `run_log`
// rows: the tick reads up to `EXPORT_BATCH_MAX` rows after the stored cursor, under the bound
// `store.exportBatch` reads with `EXPORT_LOCK`, maps each row to seam calls (`export-map.ts`),
// calls `flush()`, and moves the cursor only as `export-cursor.ts` allows.
//
// The tick runs on its own timer (V4-9), outside every run transaction, and never throws: a store
// error, a throwing adapter or a hanging endpoint costs at most this tick (invariant 32). With
// export off it maps nothing and creates no `person_ids` row: the cursor follows the log.
import { EXPORT_BATCH_MAX, type ExportBatch, isKeyRoute, routeOf } from '@asf/api';
import type { Environment, ExportFailureStatus, Telemetry } from '@asf/seams';
import { meterModeOf } from '../budget/facts.js';
import type { Exporter, ServiceContext } from '../context.js';
import { runnerModelId } from '../run/limits.js';
import {
  applyTick,
  classifyFailure,
  EXPORT_TICK_MS,
  type ExportCursorState,
  flushOutcome,
  initialExportState,
  isDue,
  type TickOutcome,
} from './export-cursor.js';
import { type MapContext, mapRow, type SeamCall } from './export-map.js';

export { EXPORT_TICK_MS } from './export-cursor.js';

/** Review m2: sends per tick while a refused batch is being split (bisecting 500 rows takes about 20). */
export const MAX_SENDS_PER_TICK = 32;

export type ExporterContext = Pick<ServiceContext, 'config' | 'store' | 'telemetry' | 'clock' | 'factory' | 'log'>;

export interface ExporterOptions {
  /** The tick's period, the base of the backoff (default `EXPORT_TICK_MS`). */
  tickMs?: number;
  /** Rows per tick (default and maximum `EXPORT_BATCH_MAX`). */
  batchRows?: number;
}

function call(t: Telemetry, c: SeamCall): void {
  switch (c.kind) {
    case 'startRun':
      t.startRun(c.a);
      return;
    case 'endRun':
      t.endRun(c.a);
      return;
    case 'step':
      t.step(c.a);
      return;
    case 'generation':
      t.generation(c.a);
      return;
    case 'event':
      t.event(c.a);
      return;
  }
}

function errorName(e: unknown): string {
  // A name only: an error message may carry a URL, a header or a row value.
  return e instanceof Error ? e.name : 'unknown';
}

/** `Exporter` over the context's store and `Telemetry` seam. One tick at a time; the caller owns the timer. */
export function createExporter(ctx: ExporterContext, opts: ExporterOptions = {}): Exporter {
  const tickMs = opts.tickMs ?? EXPORT_TICK_MS;
  const limit = Math.min(Math.max(1, opts.batchRows ?? EXPORT_BATCH_MAX), EXPORT_BATCH_MAX);
  let state: ExportCursorState = initialExportState(0);
  let backlog = 0;
  let inFlight: Promise<{ sent: number; backlog: number }> | null = null;

  const environment: Environment = ctx.config.telemetry?.environment ?? ctx.config.environment;
  const exportOn = () => ctx.config.telemetry?.enabled === true;

  /** The owner's opaque ID per forge ID, for one tick (the store creates it on first use). */
  function mapContext(): MapContext {
    const ids = new Map<number, Promise<string | null>>();
    return {
      environment,
      personId(forgeId) {
        let p = ids.get(forgeId);
        if (p === undefined) {
          p = ctx.store.opaqueId({ forgeId, ownerId: ctx.config.owner.id }).then((r) => r?.id ?? null);
          ids.set(forgeId, p);
        }
        return p;
      },
      runlessModel() {
        const cfg = ctx.factory.current();
        return cfg === null ? null : runnerModelId(cfg);
      },
      // v0.7 (request V7-9 §2): run-less steps are metered on the applied map's route.
      runlessMeterMode() {
        const cfg = ctx.factory.current();
        const route = cfg === null ? null : routeOf(cfg.models.provider, cfg.models.plan);
        return cfg !== null && route !== null && isKeyRoute(route)
          ? meterModeOf(ctx.config.deploy, cfg.models.provider)
          : null;
      },
      stepCalls: (stepId) => ctx.store.modelCallsOf(stepId),
    };
  }

  /** Maps and hands every row to the seam, then flushes. Never throws. */
  async function send(batch: Extract<ExportBatch, { kind: 'batch' }>): Promise<TickOutcome> {
    const size = { upTo: batch.upTo, rows: batch.rows.length };
    const mctx = mapContext();
    // Mapping reads the store (opaque IDs); a failure there is the store's, not the endpoint's.
    const calls: SeamCall[] = [];
    for (const row of batch.rows) {
      const r = await mapRow(row, mctx);
      if ('unmapped' in r)
        ctx.log.warn('export.unmapped', { id: row.entry.id, event: row.entry.event, why: r.unmapped });
      calls.push(...r.calls);
    }
    try {
      for (const c of calls) call(ctx.telemetry, c);
    } catch (e) {
      // The five calls never throw by contract; a broken adapter retries like a lost connection,
      // so nothing moves and the backlog shows it.
      ctx.log.error('export.adapter_failed', { error: errorName(e) });
      return { kind: 'failed', ...size, status: 'network' };
    }
    return flushOutcome(() => ctx.telemetry.flush(), size);
  }

  async function writeFailed(rows: { rows: number; status: number | 'network' | 'timeout' }[]): Promise<void> {
    for (const data of rows) {
      await ctx.store.appendLog({
        event: 'export.failed',
        data,
        decision: 'failed',
        reason: null,
        actor: 'service',
        workItemId: null,
        runId: null,
        stepId: null,
      });
    }
  }

  /**
   * Review m2: a batch the backend refuses for good (a 400 for one span it dislikes, a 413 for a
   * body over its limit) is split in half and re-sent, not lost: the halves that pass move the
   * cursor, and only a single row the backend still refuses is counted lost. After a 413 (the
   * body's size) the smaller size holds for the rest of the tick, so it does not oscillate; after
   * any other status (one row's fault) it doubles back once the cursor has moved. Each tick
   * starts at double the last size.
   */
  let size = limit;
  let splitBy: ExportFailureStatus | null = null;

  /** One batch read, send and cursor move. `split`: the batch was refused for good and halved instead. */
  async function attempt(now: Date): Promise<{ outcome: TickOutcome; rows: number; split: boolean }> {
    const batch = await ctx.store.exportBatch({ limit: size });
    let outcome: TickOutcome;
    if (batch.kind === 'busy') outcome = { kind: 'skipped' };
    else {
      state = { ...state, cursor: batch.cursor };
      outcome = batch.rows.length === 0 || !exportOn() ? { kind: 'empty', upTo: batch.upTo } : await send(batch);
    }
    const rows = batch.kind === 'batch' ? batch.rows.length : 0;
    if (outcome.kind === 'failed' && rows > 1 && classifyFailure(outcome.status) === 'lost') {
      size = Math.max(1, Math.floor(rows / 2));
      splitBy = outcome.status;
      ctx.log.warn('export.split', { status: outcome.status, rows: size });
      return { outcome, rows, split: true };
    }
    const r = applyTick(state, outcome, now, tickMs);
    // The rows first: if the cursor then fails to move, the batch is re-sent with the same IDs.
    await writeFailed(r.log);
    if (batch.kind === 'batch' && r.state.cursor > batch.cursor) {
      r.state.cursor = await ctx.store.advanceExportCursor(r.state.cursor);
    }
    state = r.state;
    if (outcome.kind === 'failed' && r.log.length > 0) ctx.log.warn('export.failed', { status: outcome.status });
    return { outcome, rows, split: false };
  }

  async function once(): Promise<{ sent: number; backlog: number }> {
    const now = ctx.clock.now();
    // Only a failure streak waits: a healthy tick runs whenever the timer fires.
    if (state.failures > 0 && !isDue(state, now)) return { sent: 0, backlog };
    // A split from an earlier tick grows back, one doubling per tick.
    size = Math.min(limit, size * 2);
    if (size === limit) splitBy = null;
    let sent = 0;
    for (let n = 0; n < MAX_SENDS_PER_TICK; n += 1) {
      const before = size;
      const a = await attempt(now);
      if (a.split) continue;
      if (a.outcome.kind === 'sent') sent += a.outcome.sent;
      // While split, the rest of the backlog goes in this tick.
      const lostRow = a.outcome.kind === 'failed' && classifyFailure(a.outcome.status) === 'lost';
      const moved = a.outcome.kind === 'sent' || lostRow;
      if (!(before < limit && moved && a.rows === before)) break;
      // Past the one row at fault, full batches again; on the way to it, grow back by doubling.
      if (splitBy !== 413) size = lostRow ? limit : Math.min(limit, size * 2);
    }
    backlog = (await ctx.store.exportBacklog()).rows;
    return { sent, backlog };
  }

  return {
    tick() {
      if (inFlight !== null) return inFlight;
      inFlight = once()
        .catch((e: unknown) => {
          ctx.log.error('export.tick_failed', { error: errorName(e) });
          return { sent: 0, backlog };
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
  };
}
