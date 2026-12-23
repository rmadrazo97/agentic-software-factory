// The tracker poll (plan-v0.8 3.2): items created in the tracker under the poll label are found
// here and recorded in `work_items` with key, tracker ID, app and gate: no title, no text (inv-70).
// Each new item is judged by `gate.ts` (inv-71); a gated one gets an `item.gated` row. Items the
// service already holds (a door's `create`, an event item, an earlier poll) are left as they are:
// status, completion and reopening stay in the tracker and are read back as `ItemFacts`.
//
// The cursor moves in the same call as the rows, after them: a crash between the two re-reads a
// page, and `putItemRef` answers an item already recorded unchanged (gated kept). A page with an
// item that has no app to run on leaves the cursor where it was, so that item is read again.
//
// With `access.fromGitHub` on (SW-3), an author GitHub cannot say anything about now is no verdict:
// the item is not recorded, and is judged again on every poll until GitHub answers. The stored cursor
// stays, so a restart finds it again; this process reads on past it, so newer items never wait for it
// (a tracker returns a limited page from one cursor). See `Waiting`.
import {
  type AuthorOf,
  type EffectiveConfig,
  type ItemFacts,
  type ItemGateReason,
  levelOrigin,
  type RequestOrigin,
  type Store,
} from '@asf/api';
import type { People, ServiceContext } from '../context.js';
import { requestApp } from '../intake/common.js';
import { rolesOn, standingOnApp } from '../intake/decision-role.js';
import { type GateVerdict, judgeAuthor } from './gate.js';
import { serialItems } from './lock.js';

export type PollStore = Pick<
  Store,
  'trackerCursor' | 'setTrackerCursor' | 'itemRefByTrackerId' | 'putItemRef' | 'appendLog'
>;

export type PollCtx = Pick<ServiceContext, 'tracker' | 'factory' | 'log'> &
  // AU-1: `config.owner`, to record an issue the owner filed as `owner` (absent: origin unknown).
  // `forge` and `personId`: the author's role, with `access.fromGitHub` on (absent then: gated).
  Partial<Pick<ServiceContext, 'control' | 'config' | 'forge'>> & {
    store: PollStore & Partial<Pick<Store, 'personId'>>;
    people: Pick<People, 'authorize'>;
  };

/** What one poll did: counts only (no key list in logs beyond the per-item lines). */
export interface PollReport {
  seen: number;
  recorded: number;
  gated: number;
  /** New items with no single app to run on (left unrecorded: nothing starts). */
  unplaced: number;
  /** `access.fromGitHub` on: new items whose author could not be read (left unrecorded). Absent: none. */
  unreadable?: number;
}

/**
 * Items left unrecorded because their author could not be read. `from`: the stored cursor, not moved
 * while any waits. `at`: how far this process has read past it. A change to a waiting item comes back
 * in a later page and replaces the facts kept here.
 */
interface Waiting {
  from: string | null;
  at: string;
  items: readonly ItemFacts[];
}
const waitingByStore = new WeakMap<object, Waiting>();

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

/**
 * AU-1: a polled item's request origin. `owner` when the forge's record of the author is the
 * configured owner's ID (never the text or the association field) and the item is not gated;
 * `level:<x>` for a team member the people registry placed at level x on this poll (the gate's
 * `authorize`, from the forge's ID, never a name in the text); `other` for anyone else (a non-member,
 * a bot, an App, an unreadable author or level).
 */
export function pollOrigin(author: AuthorOf, verdict: GateVerdict, ownerId: number): RequestOrigin {
  if (verdict.gated || author.reason !== 'user' || author.forgeId === null) return 'other';
  if (author.forgeId === ownerId) return 'owner';
  return verdict.level ? levelOrigin(verdict.level) : 'other';
}

/**
 * Who judges an item's author. With `access.fromGitHub` on (SW-3): their GitHub role on the item's
 * app's repository, read live, against the table's need for the action, so the control repository
 * opens no app; the opaque ID is made only for a person who passed (inv-78). Off: the levels.
 */
function authorsOn(ctx: PollCtx, app: string): Pick<People, 'authorize'> {
  if (!rolesOn(ctx)) return ctx.people;
  return {
    async authorize(forgeId, action) {
      const { config, factory, forge, log, store } = ctx;
      if (!config || !forge || !store.personId) return { ok: false, rule: 'level-unreadable' };
      const s = await standingOnApp({ config, factory, forge, log }, action, forgeId, app);
      if (!s.ok) return { ok: false, rule: s.why };
      return { ok: true, person: { opaqueId: (await store.personId(forgeId)).id, level: s.level } };
    },
  };
}

/** One poll of the tracker label. Throws only what the tracker or the store throws. */
export async function pollTrackerItems(ctx: PollCtx): Promise<PollReport> {
  const report: PollReport = { seen: 0, recorded: 0, gated: 0, unplaced: 0 };
  // Correctness review 8: no poll while paused (`tracker export` runs then, and maps each issue it
  // creates before a poll can record it as a new item). The cursor stays: nothing is lost.
  if (ctx.control && (await ctx.control.paused())) return report;
  const cursor = await ctx.store.trackerCursor();
  const kept = waitingByStore.get(ctx.store);
  const waiting = kept?.from === cursor ? kept : undefined;
  const { items, cursor: next } = await ctx.tracker.changedSince(waiting ? waiting.at : cursor);
  const read = new Set(items.map((f) => f.trackerId));
  const again = (waiting?.items ?? []).filter((f) => !read.has(f.trackerId));
  const unread: ItemFacts[] = [];
  for (const facts of [...again, ...items]) {
    report.seen += 1;
    if ((await serialItems(ctx.tracker, () => recordOne(ctx, facts, report))) === 'unreadable') unread.push(facts);
  }
  if (unread.length > 0) report.unreadable = unread.length;
  // Correctness review 9: an item with no app to run on is not lost. The cursor stays where it was,
  // so the next poll reads it again (and it is recorded once the config names one app); what this
  // poll recorded is read again and left as it is (`itemRefByTrackerId`).
  if (report.unplaced > 0) return report;
  if (unread.length > 0) {
    waitingByStore.set(ctx.store, { from: cursor, at: next, items: unread });
    return report;
  }
  waitingByStore.delete(ctx.store);
  if (next !== cursor) await ctx.store.setTrackerCursor(next);
  return report;
}

/** Records one new item. `unreadable`: nothing was recorded, as its author could not be read (switch on). */
async function recordOne(ctx: PollCtx, facts: ItemFacts, report: PollReport): Promise<'unreadable' | 'done'> {
  if (await ctx.store.itemRefByTrackerId(facts.trackerId)) return 'done';
  // Closed before the service saw it: nobody asked for work.
  if (facts.status === 'completed' || facts.status === 'cancelled') return 'done';
  const app = pollApp(ctx.factory.current(), facts.appLabels);
  if (!app) {
    report.unplaced += 1;
    ctx.log.warn('items.poll.unplaced', { key: facts.key });
    return 'done';
  }
  const author = await ctx.tracker.authorOf(facts.key);
  const verdict = await judgeAuthor(author, authorsOn(ctx, app));
  if (rolesOn(ctx) && verdict.gated && verdict.reason === 'unavailable') {
    ctx.log.warn('items.poll.unreadable', { key: facts.key });
    return 'unreadable';
  }
  const { ref, created } = await ctx.store.putItemRef({
    key: facts.key,
    trackerId: facts.trackerId,
    app,
    gated: verdict.gated,
    eventKind: null,
    requester: verdict.gated ? null : verdict.requester,
    // AU-1: `owner` only when the forge records the configured owner's account as the author; a
    // team member's level as `authorize` read it just now.
    ...(ctx.config ? { requestOrigin: pollOrigin(author, verdict, ctx.config.owner.id) } : {}),
    actor: 'service',
  });
  if (!created) return 'done';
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
  return 'done';
}
