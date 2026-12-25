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
// (a tracker returns a limited page from one cursor). See `Waiting`. A failing GitHub answers slowly
// and triage waits for the poll, so one poll asks little of it: see `Unread`.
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
import type { RoutedPage } from './app-trackers.js';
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
  /** `access.fromGitHub` on: new items left waiting, as their author could not be read. Absent: none. */
  unreadable?: number;
}

/**
 * Items left unrecorded because their author could not be read. `from`: the stored cursor, not moved
 * while any waits. `at`: how far this process has read past it. `items`: in the order the next poll
 * asks about them, those this poll did not get to first, so none waits behind authors who never read.
 */
interface Waiting {
  from: string | null;
  at: string | null;
  items: readonly WaitingItem[];
}
interface WaitingItem {
  facts: ItemFacts;
  /** The issue's author, once read (an issue keeps its author). */
  author?: AuthorOf;
}
const waitingByStore = new WeakMap<object, Waiting>();

/** An app is asked about no more in a poll after this many failures in a row (an author fails once). */
export const UNREADABLE_AUTHORS_MAX = 3;

/** What one poll could not read: nothing is asked twice, and a failing repository is soon left alone. */
class Unread {
  private readonly authors = new Set<string>();
  private readonly inARow = new Map<string, number>();
  /** `trackers`: key prefixes whose tracker did not answer this poll. */
  constructor(private readonly trackers: ReadonlySet<string>) {}
  trackerDown(key: string): boolean {
    return this.trackers.has(key.slice(0, key.lastIndexOf('-')));
  }
  appDown(app: string): boolean {
    return (this.inARow.get(app) ?? 0) >= UNREADABLE_AUTHORS_MAX;
  }
  has(app: string, author: AuthorOf | undefined): boolean {
    return author?.forgeId != null && this.authors.has(`${app}#${author.forgeId}`);
  }
  /** `author`: whose role was unreadable; undefined when the issue itself was. */
  add(app: string, author: AuthorOf | undefined): void {
    if (author?.forgeId != null) this.authors.add(`${app}#${author.forgeId}`);
    this.inARow.set(app, (this.inARow.get(app) ?? 0) + 1);
  }
  answered(app: string): void {
    this.inARow.delete(app);
  }
}

/**
 * What became of one item. The last three are left waiting, in the order the next poll takes them:
 * not asked about, skipped because its author was unreadable a moment ago, and asked about in vain.
 */
type Outcome = 'done' | 'unplaced' | 'not-asked' | 'same-author' | 'unreadable';
const WAITS = ['not-asked', 'same-author', 'unreadable'] as const satisfies readonly Outcome[];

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
  const page: RoutedPage = await ctx.tracker.changedSince(waiting ? waiting.at : cursor);
  const { items, cursor: next } = page;
  const unread = new Unread(new Set(page.unread));
  const changed = new Map(items.map((f) => [f.trackerId, f]));
  const held = new Set(waiting?.items.map((w) => w.facts.trackerId));
  // New items first, then the waiting ones. One this page returned again is judged by its new facts.
  const queue = [
    ...items.filter((f) => !held.has(f.trackerId)).map((facts) => ({ item: { facts } as WaitingItem, old: false })),
    ...(waiting?.items ?? []).map((w) => {
      const facts = changed.get(w.facts.trackerId);
      return { item: facts ? { ...w, facts } : w, old: !facts };
    }),
  ];
  const left: { item: WaitingItem; rank: number }[] = [];
  for (const { item, old } of queue) {
    report.seen += 1;
    const outcome = await serialItems(ctx.tracker, () => recordOne(ctx, item, old, report, unread));
    const rank = (WAITS as readonly Outcome[]).indexOf(outcome);
    // A waiting item with no app to run on now stays too: this process has read past it.
    if (rank >= 0) left.push({ item, rank });
    else if (outcome === 'unplaced' && held.has(item.facts.trackerId)) left.push({ item, rank: 0 });
  }
  const stays = left.sort((a, b) => a.rank - b.rank).map((l) => l.item);
  if (stays.length > 0) report.unreadable = stays.length;
  const wait = (at: string | null) => waitingByStore.set(ctx.store, { from: cursor, at, items: stays });
  // Correctness review 9: an item with no app to run on is not lost. The cursor stays where it was,
  // so the next poll reads it again (and it is recorded once the config names one app); what this
  // poll recorded is read again and left as it is (`itemRefByTrackerId`).
  if (report.unplaced > 0) {
    if (waiting || stays.length > 0) wait(waiting ? waiting.at : cursor);
    return report;
  }
  if (stays.length > 0) {
    wait(next);
    return report;
  }
  waitingByStore.delete(ctx.store);
  if (next !== cursor) await ctx.store.setTrackerCursor(next);
  return report;
}

/**
 * A waiting item as its tracker has it now: it may have been closed or deleted since, or have lost
 * the label the poll lists by. `gone`: nothing to record. Ask only a tracker that answered this
 * poll's listing: in a repository the App lost, every issue looks deleted.
 */
async function waitingNow(ctx: PollCtx, facts: ItemFacts): Promise<'open' | 'gone' | 'unreadable'> {
  let now: ItemFacts | undefined;
  try {
    [now] = await ctx.tracker.facts([facts.key]);
  } catch {
    return 'unreadable';
  }
  if (now?.trackerId !== facts.trackerId) return 'gone';
  return now.status === 'completed' || now.status === 'cancelled' ? 'gone' : 'open';
}

/**
 * Records one new item, or says why it waits (switch on only: nothing was recorded, as its author
 * could not be read). `old`: a waiting item whose facts are an earlier poll's.
 */
async function recordOne(
  ctx: PollCtx,
  item: WaitingItem,
  old: boolean,
  report: PollReport,
  unread: Unread,
): Promise<Outcome> {
  const { facts } = item;
  if (await ctx.store.itemRefByTrackerId(facts.trackerId)) return 'done';
  // Closed before the service saw it: nobody asked for work.
  if (facts.status === 'completed' || facts.status === 'cancelled') return 'done';
  const app = pollApp(ctx.factory.current(), facts.appLabels);
  if (!app) {
    report.unplaced += 1;
    ctx.log.warn('items.poll.unplaced', { key: facts.key });
    return 'unplaced';
  }
  const on = rolesOn(ctx);
  if ((old && unread.trackerDown(facts.key)) || (on && unread.appDown(app))) return 'not-asked';
  if (on && unread.has(app, item.author)) return 'same-author';
  const unreadable = (who?: AuthorOf): Outcome => {
    unread.add(app, who);
    ctx.log.warn('items.poll.unreadable', { key: facts.key, app });
    if (unread.appDown(app)) ctx.log.warn('items.poll.app-unreadable', { app });
    return 'unreadable';
  };
  if (old) {
    const now = await waitingNow(ctx, facts);
    if (now === 'unreadable') return unreadable();
    if (now === 'gone') {
      ctx.log.info('items.poll.gone', { key: facts.key });
      return 'done';
    }
  }
  const author = item.author ?? (await ctx.tracker.authorOf(facts.key));
  if (on) {
    // `not-found` for an issue just listed: the App lost the repository since (or GitHub is catching up).
    if (author.reason === 'unavailable' || author.reason === 'not-found') return unreadable();
    item.author = author;
    if (unread.has(app, author)) return 'same-author';
  }
  const verdict = await judgeAuthor(author, authorsOn(ctx, app));
  if (on) {
    if (verdict.gated && verdict.reason === 'unavailable') return unreadable(author);
    unread.answered(app);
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
