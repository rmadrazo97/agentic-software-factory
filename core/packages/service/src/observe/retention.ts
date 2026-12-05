// Retention (plan-v0.4 §3.4, §3.5; decision 27). One sweep deletes expired run text, redacts old
// brief bodies and, once a day, prunes the run log past 12 months. The timers are V4-9's (an hourly
// call to `sweep`, outside the loop that drives runs); the sweep decides when a prune is due.
//
// Clocks. Text expiry is judged at the service clock's `now` (`expires_at` comes from it), with the
// store's database-clock backstop at `TEXT_TTL_DAYS`; brief redaction at `now - TEXT_TTL_DAYS`,
// with the same database-clock backstop (review m3); the run-log prune by the database's `now()`
// only, like the trigger that guards the delete, so no caller can widen it. A running or waiting
// run's brief is skipped by the store (§13 call 3) and redacted by the first sweep after the run
// ends; a queued run's is not skipped (review m3), and its start check refuses `text-expired`.
import { TEXT_TTL_DAYS } from '@asf/api';
import type { Retention, ServiceContext } from '../context.js';
import { lessonsOf } from '../learn/record.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How often the run log is pruned (3.5: "a daily tick"). The sweep itself is hourly (3.4). */
export const PRUNE_EVERY_MS = DAY_MS;

export type RetentionContext = Pick<ServiceContext, 'store' | 'clock' | 'log'>;

export interface RetentionOptions {
  /** Default `PRUNE_EVERY_MS`. Measured on the service clock from the last successful prune. */
  pruneEveryMs?: number;
}

export type SweepResult = Awaited<ReturnType<Retention['sweep']>>;

/** The redaction bound of 3.4 step 2: briefs created before this are past `TEXT_TTL_DAYS`. */
export function briefRedactionBound(now: Date): Date {
  return new Date(now.getTime() - TEXT_TTL_DAYS * DAY_MS);
}

/**
 * The `Retention` part (`ServiceContext.retention`). Takes the context or a getter for it (the
 * wiring builds parts before the context is frozen, like `createRecovery`).
 *
 * `sweep()` never throws once the context is wired: each part runs on its own, a failed part is
 * a warning with its name (no data) and counts 0, and a failed prune is tried again on the next
 * sweep. Calls do not overlap: a sweep started while one runs answers that one's result.
 * Idempotent: a second sweep at the same time deletes nothing and writes no row.
 */
export function createRetention(
  ctx: RetentionContext | (() => RetentionContext),
  opts: RetentionOptions = {},
): Retention {
  const get = typeof ctx === 'function' ? ctx : () => ctx;
  const pruneEveryMs = opts.pruneEveryMs ?? PRUNE_EVERY_MS;
  let lastPruneMs: number | null = null;
  let inFlight: Promise<SweepResult> | null = null;

  async function part(c: RetentionContext, name: string, fn: () => Promise<number>): Promise<number | null> {
    try {
      return await fn();
    } catch (err) {
      c.log.warn('observe.retention_failed', { part: name, error: err instanceof Error ? err.name : 'unknown' });
      return null;
    }
  }

  async function run(): Promise<SweepResult> {
    const c = get();
    const now = c.clock.now();
    const texts = (await part(c, 'texts', () => c.store.deleteExpiredTexts(now))) ?? 0;
    const briefs = (await part(c, 'briefs', () => c.store.redactBriefs({ olderThan: briefRedactionBound(now) }))) ?? 0;
    if (texts > 0 || briefs > 0) {
      // 3.4 step 4: one row per sweep that deleted something, counts only.
      await part(c, 'log', async () => {
        await c.store.appendLog({
          event: 'text.expired',
          data: { texts, briefs },
          workItemId: null,
          runId: null,
          stepId: null,
          decision: 'info',
          reason: null,
          actor: 'service',
        });
        return 1;
      });
      c.log.info('observe.text_expired', { texts, briefs });
    }
    // AU-17: expired lessons are deleted whether or not learning is still on (empty table: nothing).
    const lessons = lessonsOf(c.store);
    if (lessons) {
      await part(c, 'lessons', async () => {
        const n = await lessons.deleteExpired(now);
        if (n > 0) c.log.info('observe.lessons_expired', { lessons: n });
        return n;
      });
    }
    let logRows = 0;
    if (lastPruneMs === null || now.getTime() - lastPruneMs >= pruneEveryMs) {
      // The store writes `log.pruned {rows, unsent}` in the prune's own transaction (3.5).
      const pruned = await part(c, 'log-prune', async () => {
        const r = await c.store.pruneLog();
        if (r.rows > 0) c.log.info('observe.log_pruned', { rows: r.rows, unsent: r.unsent });
        return r.rows;
      });
      if (pruned !== null) {
        lastPruneMs = now.getTime();
        logRows = pruned;
      }
    }
    return { texts, briefs, logRows };
  }

  return {
    sweep(): Promise<SweepResult> {
      if (inFlight) return inFlight;
      const p = run().finally(() => {
        inFlight = null;
      });
      inFlight = p;
      return p;
    },
  };
}
