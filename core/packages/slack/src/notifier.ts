// Notifications (plan §10): poll `needsYou` and `status` every 15 seconds, compare with the last
// answer held in memory and post each change to the owner's DM: a new or cleared needs-you row,
// and an item's state transition. The first answer is the baseline (one "connected" line, no
// diff). The same answer twice posts nothing. Nothing is stored.
//
// v0.2 (§3.4, attended lane "pull, not push"): `session-review` rows are never posted, and a
// session pull request's slot (`waiting_slot`, its place, its review brief) is not compared, so a
// slot change posts nothing. Rows are matched by id only; a session-pr row keeps its id.
//
// v0.3 (§3.7, §3.8): a `question` row posts the key, the count and the commands (never the
// question text); a new brief row posts the accept hand-over, and the last brief rows read are
// what `accept <key>` answers with, so that command calls no action.
//
// v0.7 (plan-v0.7 3.3): the month's notices. `config`'s budget block is read on each tick too; a
// change of the month's level posts the notice of its kind (80%, 100%, fixed text naming the line
// to change), and leaving 100% posts the resume line. With request V7-8's list of sent notices the
// door posts each notice the service sent, the day notice included. A failed `config` read posts
// nothing and does not count as the service being down (its notices wait for the next tick).
import type { AcceptHandover, NeedsYouRow, OpenItemRow } from '@asf/api';
import { type BudgetSnapshot, budgetPosts, budgetSnapshot } from './budget.js';
import type { SlackApi } from './door.js';
import { type DoorLogger, errorName } from './log.js';
import * as t from './templates.js';

export const POLL_INTERVAL_MS = 15_000;

const SESSION_KINDS: ReadonlySet<NeedsYouRow['kind']> = new Set(['session-pr', 'session-branch']);

function notified(r: NeedsYouRow): r is t.NotifiedRow {
  return r.kind !== 'session-review';
}

interface Baseline {
  /** Only the rows the notifier posts: `session-review` rows are dropped on read. */
  rows: Map<string, t.NotifiedRow>;
  items: Map<string, t.ItemSnapshot>;
}

export interface NotifierOptions {
  api: Pick<SlackApi, 'needsYou' | 'status' | 'config'>;
  post: (text: string) => Promise<boolean>;
  logger: DoorLogger;
  intervalMs?: number;
  /** The clock for the month's UTC boundary (default: the system clock). */
  now?: () => Date;
  /** v1.x ACC: the accept page's origin (`slack.yaml` `acceptUrl`); hand-overs link it. */
  acceptOrigin?: string | null;
}

export interface Notifier {
  /** One poll and compare. Safe to call while another is running (the second is skipped). */
  tick(): Promise<void>;
  /** Runs the first tick, then one every `intervalMs` until `stop`. */
  start(): Promise<void>;
  stop(): void;
  /** The hand-over of the latest brief row for `key` in the last answer read; null when none. */
  handOver(key: string): AcceptHandover | null;
}

function snapshot(i: OpenItemRow): t.ItemSnapshot {
  return {
    key: i.key,
    state: i.state,
    runState: i.runState,
    waitKind: i.waitKind,
    reason: i.reason,
    tier: i.tier,
    prNumber: i.prNumber,
    prUrl: i.prUrl,
    plain: i.plain,
    progress: i.progress,
  };
}

/** The sentence and percentage do not count: a queue reason that changes alone posts nothing. */
function sameSnapshot(a: t.ItemSnapshot, b: t.ItemSnapshot): boolean {
  return (
    a.state === b.state &&
    a.runState === b.runState &&
    a.waitKind === b.waitKind &&
    a.reason === b.reason &&
    a.tier === b.tier &&
    a.prNumber === b.prNumber &&
    a.prUrl === b.prUrl
  );
}

/** V1 plan, item 4: a change told as ready needs a decision after all (or the other way) under the same row ID. */
function answerChanged(a: t.NotifiedRow, b: t.NotifiedRow): boolean {
  if (a.kind !== 'run-pr' || b.kind !== 'run-pr' || !a.handOver || !b.handOver) return false;
  return a.handOver.state !== b.handOver.state;
}

export function createNotifier(o: NotifierOptions): Notifier {
  const intervalMs = o.intervalMs ?? POLL_INTERVAL_MS;
  const now = o.now ?? (() => new Date());
  let baseline: Baseline | null = null;
  /** The last budget block read; null before the first, on `seat` and from a service before v0.7. */
  let budget: BudgetSnapshot | null = null;
  let budgetFailing = false;
  let announced = false;
  let unreachable = false;
  let busy = false;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  async function read(previous: Baseline | null): Promise<Baseline> {
    const [needs, status] = await Promise.all([o.api.needsYou({}), o.api.status({})]);
    if (status.kind !== 'factory') throw new Error('status without a key answered for one item');
    const rows = new Map(needs.rows.filter(notified).map((r) => [r.id, r]));
    // Session rows are read from the forge on each call; when it did not answer they are
    // missing, not cleared (fail visible), so keep the last known ones.
    if (needs.forgeUnavailable && previous) {
      for (const [id, r] of previous.rows) if (SESSION_KINDS.has(r.kind) && !rows.has(id)) rows.set(id, r);
    }
    return { rows, items: new Map(status.items.map((i) => [i.key, snapshot(i)])) };
  }

  /** The final state of an item that left the open list (merged, failed, cancelled). */
  async function finalState(key: string): Promise<string> {
    try {
      const s = await o.api.status({ key });
      if (s.kind !== 'item') return t.noLongerOpen(key);
      return t.stateChanged({
        key,
        state: s.item.state,
        runState: s.run?.state ?? s.item.runState,
        waitKind: s.run?.waitKind ?? s.item.waitKind,
        reason: s.item.reason ?? s.run?.reason ?? null,
        tier: s.item.tier,
        prNumber: s.item.prNumber,
        prUrl: s.item.prUrl,
        plain: s.item.plain,
        progress: s.item.progress,
      });
    } catch (e) {
      o.logger.warn(`status of a closed item failed (${errorName(e)})`);
      return t.noLongerOpen(key);
    }
  }

  /**
   * The month's budget block; null on `seat`, from an older service, or when the read failed
   * (logged once per run of failures; never marks the service down).
   */
  async function readBudget(): Promise<BudgetSnapshot | null | 'failed'> {
    try {
      const b = (await o.api.config({})).budget;
      budgetFailing = false;
      return b ? budgetSnapshot(b, now()) : null;
    } catch (e) {
      if (!budgetFailing) o.logger.warn(`config poll failed (${errorName(e)})`);
      budgetFailing = true;
      return 'failed';
    }
  }

  async function diff(prev: Baseline, next: Baseline): Promise<string[]> {
    const posts: string[] = [];
    for (const [key, item] of next.items) {
      const before = prev.items.get(key);
      // A new item in `created` was just requested by the owner, who already has its key.
      if (before ? !sameSnapshot(before, item) : item.state !== 'created') posts.push(t.stateChanged(item));
    }
    for (const key of prev.items.keys()) if (!next.items.has(key)) posts.push(await finalState(key));
    for (const [id, row] of next.rows) {
      const before = prev.rows.get(id);
      if (!before || answerChanged(before, row)) posts.push(t.rowAdded(row, o.acceptOrigin ?? null));
    }
    for (const [id, row] of prev.rows) if (!next.rows.has(id)) posts.push(t.rowCleared(row));
    return posts;
  }

  async function tick(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      let next: Baseline;
      try {
        next = await read(baseline);
      } catch (e) {
        o.logger.warn(`poll failed (${errorName(e)})`);
        if (!announced) {
          announced = true;
          await o.post(t.connected(false));
        } else if (baseline && !unreachable) {
          await o.post(t.serviceUnreachable());
        }
        unreachable = true;
        return;
      }
      const nextBudget = await readBudget();
      if (!announced) {
        announced = true;
        baseline = next;
        if (nextBudget !== 'failed') budget = nextBudget;
        unreachable = false;
        await o.post(t.connected(true));
        return;
      }
      if (unreachable) await o.post(t.serviceBack());
      unreachable = false;
      if (!baseline) {
        baseline = next;
        if (nextBudget !== 'failed') budget = nextBudget;
        return;
      }
      const posts = await diff(baseline, next);
      baseline = next;
      if (nextBudget !== 'failed') {
        posts.push(...budgetPosts(budget, nextBudget));
        budget = nextBudget;
      }
      for (const p of posts) await o.post(p);
    } finally {
      busy = false;
    }
  }

  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick().finally(schedule);
    }, intervalMs);
  }

  function handOver(key: string): AcceptHandover | null {
    let latest: t.BriefRow | null = null;
    for (const r of baseline?.rows.values() ?? []) {
      if (r.kind === 'brief' && r.key === key && r.acceptable && (latest === null || r.version > latest.version)) {
        latest = r;
      }
    }
    return latest === null ? null : t.handOverOf(latest, o.acceptOrigin ?? null);
  }

  return {
    tick,
    handOver,
    async start() {
      await tick();
      schedule();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
