// v0.8 agentic defence (plan-v0.8-security §4, review B6; VS-6): the digest's two defence lines.
// Counts, times and one median only: no package, path, advisory ID, rule, source field or text.
// - `security` (only while the watch is on): items the watch opened in the window; the median hours
//   from an item's first sighting to its fix pull request ready (`run.transition` to `waiting (ci)`);
//   lockfiles not watched and packages not checked by each app's latest run in the window; and the
//   watch items of the window that no run has started yet ("waiting", the per-app cap).
// - `alerts` (only while a hook source and the trigger store are on): alerts accepted, the hourly
//   cap notices, and the triage verdicts (SEC-2: a benign verdict is one count and nothing else).
// A part that cannot be read is left out (the doors print what is there), never guessed as zero.
import type { AlertWeekCounts, DigestSecurity, RunLogEntry } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { hooksOn } from '../triggers/hooks.js';
import { depWatchOn } from '../watch/watch.js';

const LIMIT = 50_000;
const HOUR_MS = 3_600_000;

export type DefenceDigestContext = Pick<ServiceContext, 'store' | 'log' | 'config' | 'defence'>;

async function rows(
  ctx: DefenceDigestContext,
  from: Date,
  to: Date,
  events: readonly RunLogEntry['event'][],
): Promise<RunLogEntry[]> {
  const r = await ctx.store.digestRows({ from, to, events, limit: LIMIT });
  if (r.length >= LIMIT) throw new Error('digest: too many defence rows in the window');
  return r;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const m = s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
  return Math.round(m * 10) / 10;
}

/** `DigestView.security`, or undefined while the watch is off. */
export async function securityDigest(
  ctx: DefenceDigestContext,
  start: Date,
  end: Date,
): Promise<DigestSecurity | undefined> {
  const depWatch = ctx.defence?.depWatch;
  if (!depWatchOn(ctx) || !depWatch) return undefined;
  const runs = await depWatch.depWatchRuns({ from: start, to: end });
  const latest = new Map<string, (typeof runs)[number]>();
  for (const r of runs) latest.set(r.app, r);
  let notWatched = 0;
  let notChecked = 0;
  for (const r of latest.values()) {
    notWatched += r.notWatched.length;
    notChecked += r.notChecked;
  }
  const log = await rows(ctx, start, end, ['event.item_opened', 'run.transition']);
  // The watch's `event.item_opened` rows name no item (written before it exists): each finding's
  // item and first sighting come from the watch's own store, by app and key.
  const opened = new Map<string, Date>();
  let advisories = 0;
  for (const r of log) {
    const d = r.data as { kind?: string; source?: string; app?: string; dedupKey?: string };
    if (r.event !== 'event.item_opened' || d.kind !== 'security-update' || d.source !== 'osv') continue;
    advisories += 1;
    if (typeof d.app !== 'string' || typeof d.dedupKey !== 'string') continue;
    const item = await depWatch.openDepItem(d.app, d.dedupKey);
    if (item && !opened.has(item.workItemId)) opened.set(item.workItemId, item.firstSeenAt);
  }
  const ready = new Map<string, Date>();
  const started = new Set<string>();
  for (const r of log) {
    if (r.event !== 'run.transition' || !r.workItemId || !opened.has(r.workItemId)) continue;
    started.add(r.workItemId);
    const d = r.data as { to?: string; waitKind?: string | null };
    if (d.to === 'waiting' && d.waitKind === 'ci' && !ready.has(r.workItemId)) ready.set(r.workItemId, r.at);
  }
  const hours: number[] = [];
  for (const [item, at] of ready) {
    const seen = opened.get(item);
    if (seen) hours.push(Math.max(0, (at.getTime() - seen.getTime()) / HOUR_MS));
  }
  return {
    advisories,
    medianHoursToPr: median(hours),
    notWatched,
    notChecked,
    waiting: [...opened.keys()].filter((k) => !started.has(k)).length,
  };
}

/** `DigestView.alerts`, or undefined while no hook source (or the trigger store) is on. */
export async function alertsDigest(
  ctx: DefenceDigestContext,
  start: Date,
  end: Date,
): Promise<AlertWeekCounts | undefined> {
  if (!hooksOn(ctx.config.deploy?.hooks) || !ctx.defence?.triggers) return undefined;
  const log = await rows(ctx, start, end, ['alert.received', 'alert.capped', 'alert.triaged']);
  let alerts = 0;
  let capped = 0;
  let benign = 0;
  let raised = 0;
  for (const r of log) {
    if (r.event === 'alert.received') alerts += 1;
    else if (r.event === 'alert.capped') capped += 1;
    else if (r.event === 'alert.triaged') {
      const v = (r.data as { verdict?: string }).verdict;
      if (v === 'benign') benign += 1;
      else if (v === 'unclear' || v === 'suspected') raised += 1;
    }
  }
  return { alerts, capped, benign, raised };
}

/** Both lines, each read on its own; one that fails is left out and logged by name. */
export async function defenceDigest(
  ctx: DefenceDigestContext,
  start: Date,
  end: Date,
): Promise<{ security?: DigestSecurity; alerts?: AlertWeekCounts }> {
  const out: { security?: DigestSecurity; alerts?: AlertWeekCounts } = {};
  try {
    const s = await securityDigest(ctx, start, end);
    if (s) out.security = s;
  } catch (e) {
    ctx.log.warn('digest.part_failed', { part: 'security', error: e instanceof Error ? e.name : 'unknown' });
  }
  try {
    const a = await alertsDigest(ctx, start, end);
    if (a) out.alerts = a;
  } catch (e) {
    ctx.log.warn('digest.part_failed', { part: 'alerts', error: e instanceof Error ? e.name : 'unknown' });
  }
  return out;
}
