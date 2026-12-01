// `sre`'s poller (plan-v0.8 3.6, owner call 3; decision 50; inv-81). One poll reads the forge's
// three fixed event kinds for every app whose merged Policy `triggers` list one: a red check on the
// protected branch, an update-bot pull request, an open security alert. `release`'s
// `evaluateSreEvents` keeps the well-formed ones as fixed-field wake-ups, drops the rest and
// deduplicates against the items already opened (`event.item_opened` rows). Each wake-up writes its
// `event.item_opened` row first, then opens one tracker item from `EventFields` (no free text), one
// `work_items` row (`event_kind`, never gated, no requester) and the service-built brief.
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
  factoryBranch,
  type SreWakeup,
  type Store,
} from '@asf/api';
import { evaluateSreEvents, type SreApp } from '@asf/release';
import type { ServiceContext } from '../context.js';
import { DAY_MS } from '../intake/common.js';
import { serialItems } from '../items/lock.js';
import { newRunRoute } from '../run/key-route.js';
import { eventDraftBrief, eventFieldsOf } from './fields.js';

/**
 * The update bots whose pull requests wake `sre` (ours): GitHub's `dependabot[bot]` and the hosted
 * `renovate[bot]`, by their fixed numeric user IDs. A login is never trusted. A client-run bot
 * needs its ID here: a v1.x config field on a named need.
 */
export const UPDATE_BOT_IDS: readonly number[] = [49699333, 29139614];

/** How far back each poll reads forge events; dedup makes re-reading harmless. */
export const EVENT_LOOKBACK_MS = DAY_MS;

/** The agent of an event item's run (plan 3.6: `sre`, the maintenance lane's card). */
export const SRE_AGENT = 'core:sre';

/** `event.item_opened` rows read for dedup, at most. */
const OPENED_ROWS_MAX = 20_000;

export type EventsStore = Pick<Store, 'digestRows' | 'putItemRef' | 'appendLog' | 'insertDraftBrief'> &
  Partial<Pick<Store, 'acceptEventBrief' | 'updateRun'>>;

export type EventsCtx = Pick<ServiceContext, 'forge' | 'tracker' | 'factory' | 'clock' | 'log' | 'control'> &
  Partial<Pick<ServiceContext, 'routes' | 'sandbox'>> & {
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
    // v0.8 (inv-83): a killed app opens no item and queues no run until it is resumed.
    if (await appBlocked(ctx, app)) continue;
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
  const opened = openedKeys(rows);

  const result = evaluateSreEvents({ apps, checks, pulls, advisories, opened });
  report.skipped = result.skipped.length;
  for (const w of result.wakeups) {
    const key = await serialItems(ctx.tracker, () => openEventItem(ctx, w, now));
    if (key) report.opened.push(key);
  }
  return report;
}

/**
 * The wake-ups already opened, from the `event.item_opened` rows oldest first: a row records its
 * dedup key, and a later row of the same key with decision `failed` (the tracker refused it) lets
 * the next poll try it again (v0.8 correctness review 11).
 */
export function openedKeys(rows: readonly { event: string; decision: string; data: unknown }[]): Set<string> {
  const opened = new Set<string>();
  for (const r of rows) {
    if (r.event !== 'event.item_opened') continue;
    const key = (r.data as { dedupKey?: unknown }).dedupKey;
    if (typeof key !== 'string') continue;
    if (r.decision === 'failed') opened.delete(key);
    else opened.add(key);
  }
  return opened;
}

/** v0.8 (inv-83): whether an app kill blocks `app`; an unreadable block reads blocked (fail closed). */
async function appBlocked(ctx: Pick<EventsCtx, 'control' | 'log'>, app: string): Promise<boolean> {
  if (!ctx.control.appKilled) return false;
  try {
    return await ctx.control.appKilled(app);
  } catch {
    ctx.log.warn('events.poll.app-blocks-unread', { app });
    return true;
  }
}

/**
 * Opens one event item. The dedup row first (v0.8 correctness review 11: a crash or a store error
 * after the tracker write can never open the wake-up twice), then the tracker item (its key is the
 * item's key), the row and the brief. A tracker refusal writes the dedup key's `failed` row, so the
 * wake-up comes back next poll; a crash between the two loses it rather than doubling it.
 */
export async function openEventItem(ctx: EventsCtx, w: SreWakeup, now: Date): Promise<string | null> {
  const fields = eventFieldsOf(w);
  const brief = eventDraftBrief(w);
  const dedupRow = (decision: 'ok' | 'failed') =>
    ctx.store.appendLog({
      event: 'event.item_opened',
      data: w,
      workItemId: null,
      runId: null,
      stepId: null,
      decision,
      reason: null,
      actor: 'service',
    });
  await dedupRow('ok');
  let facts: Awaited<ReturnType<EventsCtx['tracker']['create']>>;
  try {
    facts = await ctx.tracker.create({ kind: 'event', app: w.app, event: fields });
  } catch {
    ctx.log.warn('events.open.tracker-unavailable', { kind: w.kind, app: w.app });
    await dedupRow('failed');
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
  const draft = await ctx.store.insertDraftBrief({
    workItemId: ref.workItemId,
    body: brief,
    sha256: briefSha256(brief),
    expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
    actor: 'service',
  });
  ctx.log.info('events.open.opened', { key: ref.key, kind: w.kind });
  await startEventRun(
    ctx,
    { workItemId: ref.workItemId, key: ref.key, app: w.app, briefId: draft.id, sha256: draft.sha256 },
    now,
  );
  return ref.key;
}

/**
 * Plan 3.6 (decision 50; request V8-4 §1): the event item's brief is the service's own row of fixed
 * fields; nobody accepts it. Its run is queued at once: lane `maintenance`, agent `core:sre`,
 * trigger the event kind, from the app's protected head. Its start class is `background` (no person
 * accepted it) and its pull request waits for a person at approve-merge, as every fix does. Anything
 * that cannot be read leaves the item `triaged` (its draft expires as any other): nothing starts.
 */
async function startEventRun(
  ctx: EventsCtx,
  i: { workItemId: string; key: string; app: string; briefId: string; sha256: string },
  now: Date,
): Promise<void> {
  const accept = ctx.store.acceptEventBrief;
  const update = ctx.store.updateRun;
  const config = ctx.factory.current();
  const app = config?.apps[i.app];
  if (!accept || !update || !ctx.routes || !ctx.sandbox || !config || !app) return;
  // v0.8 (inv-83): a run of a killed app is never queued (the item waits `triaged`, as when unreadable).
  if (await appBlocked(ctx, i.app)) return;
  try {
    const modelId = Object.hasOwn(config.models.tiers, config.runner.model)
      ? config.models.tiers[config.runner.model]
      : undefined;
    if (!modelId) throw new Error('model-not-mapped');
    const { route, spendNote } = newRunRoute({ routes: ctx.routes }, config);
    const head = await ctx.forge.defaultBranch(app.repo);
    const delivered = ctx.sandbox.delivers();
    const r = await accept.call(ctx.store, {
      briefId: i.briefId,
      sha256: i.sha256,
      at: now,
      run: {
        workItemId: i.workItemId,
        app: i.app,
        lane: 'maintenance',
        agent: SRE_AGENT,
        route,
        spendNote,
        isolationDelivered: delivered.isolation,
        egressDelivered: delivered.egress,
        harnessType: config.runner.harness.type,
        harnessVersion: config.runner.harness.version,
        modelTier: config.runner.model,
        modelId,
        factoryCommit: config.commit,
        appCommit: head.sha,
        branch: `factory/${i.key}-pending`,
        // v0.8 agentic defence (§4): written at insert; nobody accepts an event item. VS-3/VS-4 pass
        // `securityItem` for `critical`, `high` and `MAL-` items.
        startClass: 'background',
      },
      actor: 'service',
    });
    // The branch is named from the run (signals: never from an event's text), as an accept names it.
    await update.call(ctx.store, r.run.id, { branch: factoryBranch(i.key, r.run.id) });
    ctx.log.info('events.run.queued', { key: i.key, runId: r.run.id });
  } catch (e) {
    ctx.log.warn('events.run.not-queued', { key: i.key, error: e instanceof Error ? e.name : 'unknown' });
  }
}
