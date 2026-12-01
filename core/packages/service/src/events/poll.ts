// `sre`'s poller (plan-v0.8 3.6, owner call 3; decision 50; inv-81). One poll reads the forge's
// three fixed event kinds for every app whose merged Policy `triggers` list one: a red check on the
// protected branch, an update-bot pull request, an open security alert. `release`'s
// `evaluateSreEvents` keeps the well-formed ones as fixed-field wake-ups, drops the rest and
// deduplicates against the items already opened (`event.item_opened` rows). Each wake-up opens one
// tracker item from `EventFields` (no free text), one `work_items` row (`event_kind`, never gated,
// no requester), the `event.item_opened` row and the service-built brief.
//
// Nobody accepts an event brief (3.6). The store has no query yet that queues a run on a brief the
// service accepted (request V8-4 §1), so the item waits `triaged` with its brief: nothing starts on
// it until that query exists, and its draft expires as any other (fail closed).
import {
  briefSha256,
  DRAFT_BRIEF_EXPIRY_DAYS,
  EVENT_KINDS,
  type EventKind,
  type ForgeAdvisory,
  type ForgeCheckEvent,
  type ForgePullEvent,
  type SreWakeup,
  type Store,
} from '@asf/api';
import { evaluateSreEvents, type SreApp } from '@asf/release';
import type { ServiceContext } from '../context.js';
import { DAY_MS } from '../intake/common.js';
import { serialItems } from '../items/lock.js';
import { eventDraftBrief, eventFieldsOf } from './fields.js';

/**
 * The update bots whose pull requests wake `sre` (ours): GitHub's `dependabot[bot]` and the hosted
 * `renovate[bot]`, by their fixed numeric user IDs. A login is never trusted. A client-run bot
 * needs its ID here: a v1.x config field on a named need.
 */
export const UPDATE_BOT_IDS: readonly number[] = [49699333, 29139614];

/** How far back each poll reads forge events; dedup makes re-reading harmless. */
export const EVENT_LOOKBACK_MS = DAY_MS;

/** `event.item_opened` rows read for dedup, at most. */
const OPENED_ROWS_MAX = 20_000;

export type EventsStore = Pick<Store, 'digestRows' | 'putItemRef' | 'appendLog' | 'insertDraftBrief'>;

export type EventsCtx = Pick<ServiceContext, 'forge' | 'tracker' | 'factory' | 'clock' | 'log' | 'control'> & {
  store: EventsStore;
};

export interface EventsReport {
  /** Apps read (their Policy lists an event kind and the forge answered). */
  apps: number;
  opened: string[];
  skipped: number;
  /** Apps whose forge reads failed this poll (nothing opened for them). */
  unreadable: number;
}

function isEventKind(t: string): t is EventKind {
  return (EVENT_KINDS as readonly string[]).includes(t);
}

/** One poll of the three event kinds. Throws only what the store throws. */
export async function pollSreEvents(ctx: EventsCtx): Promise<EventsReport> {
  const report: EventsReport = { apps: 0, opened: [], skipped: 0, unreadable: 0 };
  const config = ctx.factory.current();
  if (!config || (await ctx.control.paused())) return report;
  const now = ctx.clock.now();
  const since = new Date(now.getTime() - EVENT_LOOKBACK_MS);

  const apps: SreApp[] = [];
  const checks: ForgeCheckEvent[] = [];
  const pulls: ForgePullEvent[] = [];
  const advisories: ForgeAdvisory[] = [];
  for (const [app, entry] of Object.entries(config.apps)) {
    const policy = Object.hasOwn(config.policy.apps, app) ? config.policy.apps[app] : undefined;
    const kinds = (policy?.triggers ?? []).filter(isEventKind);
    if (kinds.length === 0) continue;
    try {
      const branch = await ctx.forge.defaultBranch(entry.repo);
      const events = kinds.some((k) => k !== 'security-update') ? await ctx.forge.events(entry.repo, since) : [];
      const alerts = kinds.includes('security-update') ? await ctx.forge.advisories(entry.repo) : [];
      for (const e of events) {
        if (e.type === 'check') checks.push(e);
        else pulls.push(e);
      }
      advisories.push(...alerts);
      apps.push({
        app,
        repo: entry.repo,
        protectedBranch: branch.name,
        triggers: kinds,
        updateBotIds: UPDATE_BOT_IDS,
      });
      report.apps += 1;
    } catch {
      report.unreadable += 1;
      ctx.log.warn('events.poll.forge-unavailable', { app });
    }
  }
  if (apps.length === 0) return report;

  const rows = await ctx.store.digestRows({
    from: new Date(0),
    to: new Date(Date.UTC(9999, 0, 1)),
    events: ['event.item_opened'],
    limit: OPENED_ROWS_MAX,
  });
  const opened = new Set<string>();
  for (const r of rows) if (r.event === 'event.item_opened') opened.add(r.data.dedupKey);

  const result = evaluateSreEvents({ apps, checks, pulls, advisories, opened });
  report.skipped = result.skipped.length;
  for (const w of result.wakeups) {
    const key = await serialItems(ctx.tracker, () => openEventItem(ctx, w, now));
    if (key) report.opened.push(key);
  }
  return report;
}

/**
 * Opens one event item. The tracker item first (its key is the item's key), then the row, the log
 * row and the brief. A tracker refusal opens nothing and the wake-up comes back next poll.
 */
export async function openEventItem(ctx: EventsCtx, w: SreWakeup, now: Date): Promise<string | null> {
  const fields = eventFieldsOf(w);
  const brief = eventDraftBrief(w);
  let facts: Awaited<ReturnType<EventsCtx['tracker']['create']>>;
  try {
    facts = await ctx.tracker.create({ kind: 'event', app: w.app, event: fields });
  } catch {
    ctx.log.warn('events.open.tracker-unavailable', { kind: w.kind, app: w.app });
    return null;
  }
  const { ref, created } = await ctx.store.putItemRef({
    key: facts.key,
    trackerId: facts.trackerId,
    app: w.app,
    gated: false,
    eventKind: w.kind,
    requester: null,
    actor: 'service',
  });
  if (!created) return null;
  await ctx.store.appendLog({
    event: 'event.item_opened',
    data: w,
    workItemId: ref.workItemId,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: 'service',
  });
  await ctx.store.insertDraftBrief({
    workItemId: ref.workItemId,
    body: brief,
    sha256: briefSha256(brief),
    expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
    actor: 'service',
  });
  ctx.log.info('events.open.opened', { key: ref.key, kind: w.kind });
  return ref.key;
}
