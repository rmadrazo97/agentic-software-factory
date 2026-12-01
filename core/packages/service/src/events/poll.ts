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
  GHSA_ID_RE,
  type RunLogEntry,
  type SreWakeup,
  type StartClass,
  type Store,
} from '@asf/api';
import { evaluateSreEvents, forgeDepKey, type SreApp } from '@asf/release';
import { startClassOf } from '../budget/start-class.js';
import type { DefencePorts, ServiceContext } from '../context.js';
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
    /**
     * v0.8 agentic defence (plan-v0.8-security §5 VS-4): the watch's store. Absent (the watch is
     * off): a forge alert opens its item as in v0.8. Present: an alert whose GHSA the watch already
     * found adds an occurrence to the watch's item instead, and a new alert's item is keyed by
     * package and GHSA (`forgeDepKey`) so the watch's later finding joins it.
     */
    defence?: Pick<DefencePorts, 'depWatch'>;
  };

export interface EventsReport {
  /** Apps read (their Policy lists an event kind and the forge answered). */
  apps: number;
  opened: string[];
  skipped: number;
  /** v0.8 agentic defence: forge alerts the watch had found already (occurrences, no new item). */
  joined: number;
  /** Apps whose forge reads failed this poll (nothing opened for them). */
  unreadable: number;
}

function isEventKind(t: string): t is EventKind {
  return (EVENT_KINDS as readonly string[]).includes(t);
}

/** One poll of the three event kinds. Throws only what the store throws. */
export async function pollSreEvents(ctx: EventsCtx): Promise<EventsReport> {
  const report: EventsReport = { apps: 0, opened: [], skipped: 0, joined: 0, unreadable: 0 };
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
    if (w.kind === 'security-update' && (await joinedWatchFinding(ctx, w, rows))) {
      report.joined += 1;
      continue;
    }
    let afterOpen: ((ref: { workItemId: string }) => Promise<void>) | undefined;
    if (w.kind === 'security-update') {
      const alert = alertOf(advisories, apps, w);
      if (alert) afterOpen = (ref) => markForgeItem(ctx, w, alert, ref.workItemId, now);
    }
    const key = await serialItems(ctx.tracker, () => openEventItem(ctx, w, now, afterOpen));
    if (key) report.opened.push(key);
  }
  return report;
}

/** The raw alert a forge wake-up came from (for its package name only; nothing else is read). */
function alertOf(
  advisories: readonly ForgeAdvisory[],
  apps: readonly SreApp[],
  w: Extract<SreWakeup, { kind: 'security-update' }>,
): ForgeAdvisory | undefined {
  const app = apps.find((a) => a.app === w.app);
  if (!app) return undefined;
  const repo = `${app.repo.owner}/${app.repo.name}`.toLowerCase();
  return advisories.find(
    (a) => a.alertNumber === w.alertNumber && `${a.repo.owner}/${a.repo.name}`.toLowerCase() === repo,
  );
}

/**
 * v0.8 agentic defence (review B7): a forge alert whose GHSA a watch finding of the same app and
 * ecosystem already carries is that finding: each such open watch item gains one occurrence, and
 * the alert's own dedup row is written (decision `info`) so the next poll skips it. True when the
 * alert was joined (no item of its own is opened). Off (no watch store): false.
 */
async function joinedWatchFinding(
  ctx: EventsCtx,
  w: Extract<SreWakeup, { kind: 'security-update' }>,
  rows: readonly RunLogEntry[],
): Promise<boolean> {
  const depWatch = ctx.defence?.depWatch;
  if (!depWatch || w.ghsaId === null) return false;
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.event !== 'event.item_opened' || r.decision !== 'ok') continue;
    const f = r.data as SreWakeup;
    if (f.kind !== 'security-update' || f.source !== 'osv' || f.app !== w.app || f.ecosystem !== w.ecosystem) continue;
    const ids = [f.advisory, f.ghsaId, ...(f.aliases ?? [])];
    if (ids.includes(w.ghsaId)) keys.add(f.dedupKey);
  }
  if (keys.size === 0) return false;
  for (const k of keys) {
    try {
      const item = await depWatch.openDepItem(w.app, k);
      if (item) await depWatch.addDepOccurrence({ workItemId: item.workItemId, at: ctx.clock.now(), actor: 'service' });
    } catch {
      ctx.log.warn('events.join.unavailable', { app: w.app });
    }
  }
  await ctx.store.appendLog({
    event: 'event.item_opened',
    data: w,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'info',
    reason: null,
    actor: 'service',
  });
  return true;
}

/** Keys a forge alert's new item by package and GHSA (`forgeDepKey`), so the watch can join it. */
async function markForgeItem(
  ctx: EventsCtx,
  w: Extract<SreWakeup, { kind: 'security-update' }>,
  alert: ForgeAdvisory,
  workItemId: string,
  now: Date,
): Promise<void> {
  const depWatch = ctx.defence?.depWatch;
  if (!depWatch || w.ghsaId === null || !GHSA_ID_RE.test(w.ghsaId)) return;
  const key = forgeDepKey(w.ecosystem, alert.packageName, w.ghsaId);
  if (key === null) return;
  try {
    await depWatch.markDepItem({
      workItemId,
      depKey: key,
      ecosystem: w.ecosystem,
      firstSeenAt: now,
      publishedAt: null,
      private: false,
      actor: 'service',
    });
  } catch {
    // A second open item of the key (a repeat alert under a new number): the item stays GHSA-keyed.
    ctx.log.warn('events.open.dep-key-refused', { kind: w.kind, app: w.app });
  }
}

/**
 * v0.8 agentic defence (plan-v0.8-security §4; inv-85): an event run's start class, written at
 * insert. `security` for a `critical`, `high` or `MAL-` security item; `background` otherwise
 * (nobody accepted the item).
 */
export function eventStartClass(w: SreWakeup): StartClass {
  const securityItem =
    w.kind === 'security-update' && (w.malicious === true || w.severity === 'critical' || w.severity === 'high');
  return startClassOf({ kind: 'run', trigger: w.kind, acceptedByLevelHolder: false, securityItem });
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
export async function appBlocked(ctx: Pick<EventsCtx, 'control' | 'log'>, app: string): Promise<boolean> {
  if (!ctx.control.appKilled) return false;
  try {
    return await ctx.control.appKilled(app);
  } catch {
    ctx.log.warn('events.poll.app-blocks-unread', { app });
    return true;
  }
}

/** An event item just opened: what its run needs. */
export interface OpenedEventItem {
  workItemId: string;
  key: string;
  app: string;
  briefId: string;
  sha256: string;
}

/**
 * Opens one event item and queues its run. The dedup row first (v0.8 correctness review 11: a
 * crash or a store error after the tracker write can never open the wake-up twice), then the
 * tracker item (its key is the item's key), the row, `afterOpen` (v0.8 agentic defence: the watch's
 * `dep_*` columns) and the brief. A tracker refusal writes the dedup key's `failed` row, so the
 * wake-up comes back next poll; a crash between the two loses it rather than doubling it.
 */
export async function openEventItem(
  ctx: EventsCtx,
  w: SreWakeup,
  now: Date,
  afterOpen?: (ref: { workItemId: string; key: string }) => Promise<void>,
): Promise<string | null> {
  const opened = await openEventItemOnly(ctx, w, now, afterOpen);
  if (!opened) return null;
  await startEventRun(ctx, opened, now, eventStartClass(w));
  return opened.key;
}

/** `openEventItem` without the run: the watch queues it itself, under its per-app cap. */
export async function openEventItemOnly(
  ctx: EventsCtx,
  w: SreWakeup,
  now: Date,
  afterOpen?: (ref: { workItemId: string; key: string }) => Promise<void>,
): Promise<OpenedEventItem | null> {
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
  if (afterOpen) await afterOpen({ workItemId: ref.workItemId, key: ref.key });
  const draft = await ctx.store.insertDraftBrief({
    workItemId: ref.workItemId,
    body: brief,
    sha256: briefSha256(brief),
    expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
    actor: 'service',
  });
  ctx.log.info('events.open.opened', { key: ref.key, kind: w.kind });
  return { workItemId: ref.workItemId, key: ref.key, app: w.app, briefId: draft.id, sha256: draft.sha256 };
}

/**
 * Plan 3.6 (decision 50; request V8-4 §1): the event item's brief is the service's own row of fixed
 * fields; nobody accepts it. Its run is queued at once: lane `maintenance`, agent `core:sre`,
 * trigger the event kind, from the app's protected head. Its start class is `background` (no person
 * accepted it) and its pull request waits for a person at approve-merge, as every fix does. Anything
 * that cannot be read leaves the item `triaged` (its draft expires as any other): nothing starts.
 */
export async function startEventRun(
  ctx: EventsCtx,
  i: OpenedEventItem,
  now: Date,
  startClass: StartClass,
): Promise<boolean> {
  const accept = ctx.store.acceptEventBrief;
  const update = ctx.store.updateRun;
  const config = ctx.factory.current();
  const app = config?.apps[i.app];
  if (!accept || !update || !ctx.routes || !ctx.sandbox || !config || !app) return false;
  // v0.8 (inv-83): a run of a killed app is never queued (the item waits `triaged`, as when unreadable).
  if (await appBlocked(ctx, i.app)) return false;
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
        // v0.8 agentic defence (§4, inv-85): written at insert (`eventStartClass`).
        startClass,
      },
      actor: 'service',
    });
    // The branch is named from the run (signals: never from an event's text), as an accept names it.
    await update.call(ctx.store, r.run.id, { branch: factoryBranch(i.key, r.run.id) });
    ctx.log.info('events.run.queued', { key: i.key, runId: r.run.id });
    return true;
  } catch (e) {
    ctx.log.warn('events.run.not-queued', { key: i.key, error: e instanceof Error ? e.name : 'unknown' });
    return false;
  }
}
