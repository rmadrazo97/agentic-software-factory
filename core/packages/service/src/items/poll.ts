// The tracker poll (plan-v0.8 3.2): items created in the tracker under the poll label are found
// here and recorded in `work_items` with key, tracker ID, app and gate: no title, no text (inv-70).
// Each new item is judged by `gate.ts` (inv-71); a gated one gets an `item.gated` row. Items the
// service already holds (a door's `create`, an event item, an earlier poll) are left as they are:
// status, completion and reopening stay in the tracker and are read back as `ItemFacts`.
//
// The cursor moves in the same call as the rows, after them: a crash between the two re-reads a
// page, and `putItemRef` answers an item already recorded unchanged (gated kept). A page with an
// item that has no app to run on leaves the cursor where it was, so that item is read again.
import type { EffectiveConfig, ItemFacts, ItemGateReason, Store } from '@asf/api';
import type { People, ServiceContext } from '../context.js';
import { requestApp } from '../intake/common.js';
import { judgeAuthor } from './gate.js';
import { serialItems } from './lock.js';

export type PollStore = Pick<
  Store,
  'trackerCursor' | 'setTrackerCursor' | 'itemRefByTrackerId' | 'putItemRef' | 'appendLog'
>;

export type PollCtx = Pick<ServiceContext, 'tracker' | 'factory' | 'log'> &
  Partial<Pick<ServiceContext, 'control'>> & {
    store: PollStore;
    people: Pick<People, 'authorize'>;
  };

/** What one poll did: counts only (no key list in logs beyond the per-item lines). */
export interface PollReport {
  seen: number;
  recorded: number;
  gated: number;
  /** New items with no single app to run on (left unrecorded: nothing starts). */
  unplaced: number;
}

/**
 * The app a polled item runs on. One tracker repo serves the install. An item with no
 * `app:<name>` label goes to the one app that takes requests (owner call 5); none or several:
 * null. An item with `app:<name>` labels (proposed decision 84) goes to the app its one label
 * names, if that app takes requests; two or more labels, or a name that is not such an app: null.
 * A null item is not recorded (fail closed: nothing starts on a guess).
 */
export function pollApp(config: EffectiveConfig | null, appLabels: readonly string[] = []): string | null {
  if (!config) return null;
  const apps = Object.keys(config.apps).filter((a) => requestApp(config, a).ok);
  if (appLabels.length > 0) {
    const named = appLabels[0] as string;
    return appLabels.length === 1 && apps.includes(named) ? named : null;
  }
  return apps.length === 1 ? (apps[0] as string) : null;
}

/** One poll of the tracker label. Throws only what the tracker or the store throws. */
export async function pollTrackerItems(ctx: PollCtx): Promise<PollReport> {
  const report: PollReport = { seen: 0, recorded: 0, gated: 0, unplaced: 0 };
  // Correctness review 8: no poll while paused (`tracker export` runs then, and maps each issue it
  // creates before a poll can record it as a new item). The cursor stays: nothing is lost.
  if (ctx.control && (await ctx.control.paused())) return report;
  const cursor = await ctx.store.trackerCursor();
  const { items, cursor: next } = await ctx.tracker.changedSince(cursor);
  for (const facts of items) {
    report.seen += 1;
    await serialItems(ctx.tracker, () => recordOne(ctx, facts, report));
  }
  // Correctness review 9: an item with no app to run on is not lost. The cursor stays where it was,
  // so the next poll reads it again (and it is recorded once the config names one app); what this
  // poll recorded is read again and left as it is (`itemRefByTrackerId`).
  if (report.unplaced > 0) return report;
  if (next !== cursor) await ctx.store.setTrackerCursor(next);
  return report;
}

async function recordOne(ctx: PollCtx, facts: ItemFacts, report: PollReport): Promise<void> {
  if (await ctx.store.itemRefByTrackerId(facts.trackerId)) return;
  // Closed before the service saw it: nobody asked for work.
  if (facts.status === 'completed' || facts.status === 'cancelled') return;
  const app = pollApp(ctx.factory.current(), facts.appLabels);
  if (!app) {
    report.unplaced += 1;
    ctx.log.warn('items.poll.unplaced', { key: facts.key });
    return;
  }
  const verdict = await judgeAuthor(await ctx.tracker.authorOf(facts.key), ctx.people);
  const { ref, created } = await ctx.store.putItemRef({
    key: facts.key,
    trackerId: facts.trackerId,
    app,
    gated: verdict.gated,
    eventKind: null,
    requester: verdict.gated ? null : verdict.requester,
    actor: 'service',
  });
  if (!created) return;
  report.recorded += 1;
  if (ref.gated) {
    report.gated += 1;
    const reason: ItemGateReason = verdict.gated ? verdict.reason : 'unavailable';
    await ctx.store.appendLog({
      event: 'item.gated',
      data: { reason },
      workItemId: ref.workItemId,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
    ctx.log.info('items.poll.gated', { key: ref.key, reason });
  } else {
    ctx.log.info('items.poll.recorded', { key: ref.key });
  }
}
