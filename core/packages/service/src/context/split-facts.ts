// Context pull request split (docs/context/context-pr-split.md, WP4): what the store says about each
// split run's notes, read from its `context.*` log rows alone (3.8). Light on purpose: `run/status.ts`,
// `intake/needs-you.ts` and the review module's tick import it statically, and it imports `@asf/api`
// only. The pass that reads the forge (`split-pass.ts`) is loaded by a dynamic import, only when the
// setting is on or the store holds a held run (inv-X-2): an install that never turned the setting on
// makes one indexed log read here and no forge call.
import {
  CONTEXT_SPLIT_NEEDS_YOU_DAYS,
  CONTEXT_SPLIT_WINDOW_DAYS,
  type ContextSplitEndedReason,
  type EffectiveConfig,
  type LogEventName,
  type RememberState,
  type RunLogEntry,
  type StoreQueries,
  type WorkItem,
} from '@asf/api';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The rows that say what became of a split run's notes (`context.split_decided` says nothing here). */
export const SPLIT_EVENTS = [
  'context.held',
  'context.held_lost',
  'context.split',
  'context.merged',
  'context.split_ended',
] as const satisfies readonly LogEventName[];

/**
 * How far back the rows are read: twice the candidate window. A run is a candidate only when it
 * ended in the last `CONTEXT_SPLIT_WINDOW_DAYS` (3.3), but its first `context.held` row was written
 * at its first publish, which can be older than that.
 */
export const SPLIT_LOOKBACK_DAYS = 2 * CONTEXT_SPLIT_WINDOW_DAYS;

/** One split run's notes, from its newest row of each kind. */
export interface RunSplit {
  runId: string;
  workItemId: string | null;
  /** The newest `context.held` row: where the notes wait, for which code head. */
  held: { branch: string; headSha: string; codeHeadSha: string; at: Date } | null;
  /** A `context.held_lost` row: the split ended for the whole run. */
  lost: { at: Date } | null;
  /** The `context.split` row: the context pull request was opened. */
  opened: { branch: string; headSha: string; pr: number; codePr: number; notes: number; at: Date } | null;
  /** A `context.merged` row: the factory merged it. */
  merged: { pr: number; at: Date } | null;
  /** A `context.split_ended` row: it ended without the factory's merge. */
  ended: { reason: ContextSplitEndedReason; at: Date } | null;
}

/** The setting, as the applied Policy holds it (as `context/merge.ts` reads it; that module is not loaded here). */
export function splitSettingOn(config: Pick<EffectiveConfig, 'policy'> | null | undefined): boolean {
  return config?.policy?.context?.autoMerge === true;
}

/** Folds rows (any order) into one `RunSplit` per run that has at least one. Pure. */
export function splitsFromRows(rows: readonly RunLogEntry[]): Map<string, RunSplit> {
  const out = new Map<string, RunSplit>();
  const sorted = [...rows].sort((a, b) => a.id - b.id);
  for (const r of sorted) {
    if (r.runId === null || r.runId === undefined) continue;
    let s = out.get(r.runId);
    if (!s) {
      s = {
        runId: r.runId,
        workItemId: r.workItemId ?? null,
        held: null,
        lost: null,
        opened: null,
        merged: null,
        ended: null,
      };
      out.set(r.runId, s);
    }
    switch (r.event) {
      case 'context.held':
        s.held = { ...r.data, at: r.at };
        break;
      case 'context.held_lost':
        s.lost ??= { at: r.at };
        break;
      case 'context.split':
        s.opened ??= { ...r.data, at: r.at };
        break;
      case 'context.merged':
        s.merged ??= { pr: r.data.pr, at: r.at };
        break;
      case 'context.split_ended':
        s.ended ??= { reason: r.data.reason, at: r.at };
        break;
      default:
        break;
    }
  }
  return out;
}

/** True when nothing more can happen to the run's notes: lost, merged, or ended. */
export function splitFinished(s: RunSplit): boolean {
  return s.lost !== null || s.merged !== null || s.ended !== null;
}

/** Every split run with a row in the last `SPLIT_LOOKBACK_DAYS`, by run ID. One indexed read (`run_log (event, at)`). */
export async function readSplits(store: Pick<StoreQueries, 'digestRows'>, now: Date): Promise<Map<string, RunSplit>> {
  const rows = await store.digestRows({
    from: new Date(now.getTime() - SPLIT_LOOKBACK_DAYS * DAY_MS),
    // `at` is the database's clock: a week ahead, so a service clock behind it hides no row.
    to: new Date(now.getTime() + 7 * DAY_MS),
    events: SPLIT_EVENTS,
  });
  return splitsFromRows(rows);
}

/** True when some run holds notes whose split has not finished: the pass then runs even with the setting off (2). */
export function anyUnfinished(splits: ReadonlyMap<string, RunSplit>): boolean {
  for (const s of splits.values()) if (s.held !== null && !splitFinished(s)) return true;
  return false;
}

/** One run's split, read from its own newest rows (status). Null: the run was never split (today's path). */
export async function runSplit(
  store: Pick<StoreQueries, 'latestRunLog'>,
  run: { id: string; workItemId: string },
): Promise<RunSplit | null> {
  const held = await store.latestRunLog({ runId: run.id, event: 'context.held' });
  if (held?.event !== 'context.held') return null;
  const [lost, opened, merged, ended] = await Promise.all([
    store.latestRunLog({ runId: run.id, event: 'context.held_lost' }),
    store.latestRunLog({ runId: run.id, event: 'context.split' }),
    store.latestRunLog({ runId: run.id, event: 'context.merged' }),
    store.latestRunLog({ runId: run.id, event: 'context.split_ended' }),
  ]);
  return {
    runId: run.id,
    workItemId: run.workItemId,
    held: { ...held.data, at: held.at },
    lost: lost?.event === 'context.held_lost' ? { at: lost.at } : null,
    opened: opened?.event === 'context.split' ? { ...opened.data, at: opened.at } : null,
    merged: merged?.event === 'context.merged' ? { pr: merged.data.pr, at: merged.at } : null,
    ended: ended?.event === 'context.split_ended' ? { reason: ended.data.reason, at: ended.at } : null,
  };
}

/**
 * The remember state of a split run (3.8): remembered once the notes merged (by the factory, or by
 * a person), not-merged after a loss, a decline, a take-back or the 7-day stop; waiting while the
 * code is merged (or the context pull request is open) and the notes are not. Null: the run's code
 * has not merged yet, and today's rule says `when-merged` or `not-merged`. A take-back after the
 * notes merged leaves them (3.6).
 */
export function splitRememberState(
  s: RunSplit,
  item: Pick<WorkItem, 'state'>,
  takenBack: boolean,
): RememberState | null {
  if (s.lost !== null) return 'not-merged';
  if (s.merged !== null) return 'remembered';
  if (s.ended !== null) return s.ended.reason === 'merged-by-person' ? 'remembered' : 'not-merged';
  if (takenBack) return 'not-merged';
  if (s.opened !== null || item.state === 'merged') return 'waiting';
  return null;
}

/**
 * What the rows alone say about a person (3.7), before any run or item is read: `open`, the context
 * pull request has been open longer than `CONTEXT_SPLIT_NEEDS_YOU_DAYS` and neither merged nor ended;
 * `lost`, the notes could not be held, in the last `CONTEXT_SPLIT_WINDOW_DAYS` (by then the recent
 * note would have expired anyway). Null: nothing to say, whatever the item is.
 */
export function splitWait(s: RunSplit, now: Date): { state: 'open' | 'lost'; since: Date } | null {
  if (s.lost !== null) {
    if (now.getTime() - s.lost.at.getTime() > CONTEXT_SPLIT_WINDOW_DAYS * DAY_MS) return null;
    return { state: 'lost', since: s.lost.at };
  }
  if (s.opened === null || s.merged !== null || s.ended !== null) return null;
  if (now.getTime() - s.opened.at.getTime() <= CONTEXT_SPLIT_NEEDS_YOU_DAYS * DAY_MS) return null;
  return { state: 'open', since: s.opened.at };
}

/**
 * Whether a split run's notes need a person (3.7): `splitWait`, except that a `lost` row also leaves
 * needs-you when the item was cancelled (its pull request closed unmerged: there is nothing to
 * remember) or taken back. Null: nothing to say.
 */
export function splitNeedsYou(
  s: RunSplit,
  item: Pick<WorkItem, 'state'>,
  takenBack: boolean,
  now: Date,
): { state: 'open' | 'lost'; since: Date } | null {
  const wait = splitWait(s, now);
  if (wait?.state === 'lost' && (item.state === 'cancelled' || takenBack)) return null;
  return wait;
}

/** The most IDs one batched store read takes (`StoreQueries.getRuns`, `getWorkItems`). */
export const BATCH_READ_MAX = 1000;

/** `read` over `ids` in batches of `BATCH_READ_MAX`, the answers joined. */
export async function inBatches<T>(
  ids: readonly string[],
  read: (ids: readonly string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += BATCH_READ_MAX) out.push(...(await read(ids.slice(i, i + BATCH_READ_MAX))));
  return out;
}
