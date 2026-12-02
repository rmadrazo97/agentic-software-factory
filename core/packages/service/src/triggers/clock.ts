// v1.x TRG, the clock half (plan-v1.x §4 "TRG"; V1x contracts design D4; wave 1 wiring). Off unless
// `DeployConfig.schedules` names a lane (absent: no tick runs, no row is written; inv-X-1). A lane's
// schedule fires for an app only while every switch is merged (X-3):
//
//   1. `DeployConfig.schedules[<lane>]`: the cron line, five fields in UTC (deployment config, a
//      human-merged change; code health: "cadence is deployment config");
//   2. `factory.yaml` declares `<lane>` as a `schedule` lane with its agent (`EffectiveConfig.scanLanes`);
//   3. `schedule` in the app's triggers (`apps.<app>.triggers`, else `policy.apps.<app>.triggers`).
//
// Firing queues one `schedule` run (no item, brief, branch or pull request) whose one `scan` step
// the worker drives like an alert run's (`run/alert-run.ts`): read-only, no credential, model-only
// egress, at most one raise. The caps: at most one firing per due time (catch-up after downtime is
// one run, never one per missed window); one `schedule` run of an app and lane live at a time; at
// least `SCHEDULE_MIN_INTERVAL_MINUTES` between due times (the minute field is one number); and the
// month: the run's class is `background`, so it waits in the queue from 80% of the monthly cap on a
// key route (TRG-3, v0.7's rule). The first sight of a schedule records its last due time and fires
// nothing, so switching a schedule on never starts a burst.
import {
  CURATOR_AGENT,
  type DeploySchedules,
  DeploySchedulesSchema,
  type EffectiveConfig,
  type Run,
  SCHEDULE_MIN_INTERVAL_MINUTES,
  type ScanInput,
  ScanInputSchema,
  type TriggerStore,
} from '@asf/api';
import type { Forge } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { appTriggers } from '../onboard/levels.js';
import { newRunRoute } from '../run/key-route.js';
import { runnerModelId } from '../run/limits.js';

/** One parsed cron line: the allowed values of each field (UTC). */
export interface Cron {
  readonly minute: number;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number> | null;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number> | null;
}

export class CronError extends Error {
  override readonly name = 'CronError';
}

const FIELD_RE = /^(?:\*|\d{1,2}(?:-\d{1,2})?)(?:\/\d{1,2})?$/;

function field(text: string, min: number, max: number, what: string): Set<number> | null {
  const out = new Set<number>();
  let star = false;
  for (const part of text.split(',')) {
    if (!FIELD_RE.test(part)) throw new CronError(`${what}: not a cron field`);
    const [range = '', stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new CronError(`${what}: bad step`);
    let lo = min;
    let hi = max;
    if (range === '*') star = stepText === undefined;
    else {
      const [a = '', b] = range.split('-');
      lo = Number(a);
      hi = b === undefined ? (stepText === undefined ? lo : max) : Number(b);
    }
    if (lo < min || hi > max || lo > hi) throw new CronError(`${what}: out of range`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return star ? null : out;
}

/**
 * Parses a five-field cron line (minute, hour, day of month, month, day of week; UTC). The minute is
 * one number, so two due times are at least an hour apart (`SCHEDULE_MIN_INTERVAL_MINUTES`). Throws
 * `CronError` (fixed text) on anything else; names, `@` macros and seconds are refused.
 */
export function parseCron(line: string): Cron {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 5) throw new CronError('five fields: minute hour day month weekday');
  const [m = '', h = '', dom = '', mon = '', dow = ''] = parts;
  if (!/^\d{1,2}$/.test(m)) {
    throw new CronError(`the minute is one number (at least ${SCHEDULE_MIN_INTERVAL_MINUTES} minutes between runs)`);
  }
  const minute = Number(m);
  if (minute > 59) throw new CronError('minute: out of range');
  const hours = field(h, 0, 23, 'hour') ?? new Set(Array.from({ length: 24 }, (_, i) => i));
  const months = field(mon, 1, 12, 'month') ?? new Set(Array.from({ length: 12 }, (_, i) => i + 1));
  const days = field(dom, 1, 31, 'day');
  const weekdaysRaw = field(dow, 0, 7, 'weekday');
  const weekdays = weekdaysRaw === null ? null : new Set([...weekdaysRaw].map((d) => d % 7));
  return { minute, hours, days, months, weekdays };
}

/** True when `t` (a whole minute, UTC) is a due time of `c`. Day and weekday combine as cron does. */
function matches(c: Cron, t: Date): boolean {
  if (t.getUTCMinutes() !== c.minute || !c.hours.has(t.getUTCHours()) || !c.months.has(t.getUTCMonth() + 1)) {
    return false;
  }
  const dom = c.days === null || c.days.has(t.getUTCDate());
  const dow = c.weekdays === null || c.weekdays.has(t.getUTCDay());
  // cron: with both restricted, either matches; with one, that one.
  if (c.days !== null && c.weekdays !== null) return c.days.has(t.getUTCDate()) || c.weekdays.has(t.getUTCDay());
  return dom && dow;
}

const HOUR_MS = 3_600_000;

/** The latest due time of `c` at or before `now`, within the last 366 days; null when none. */
export function lastDue(c: Cron, now: Date): Date | null {
  const t = new Date(now.getTime());
  t.setUTCSeconds(0, 0);
  if (t.getUTCMinutes() < c.minute) t.setTime(t.getTime() - HOUR_MS);
  t.setUTCMinutes(c.minute);
  for (let i = 0; i <= 366 * 24; i += 1) {
    if (matches(c, t)) return t;
    t.setTime(t.getTime() - HOUR_MS);
  }
  return null;
}

/**
 * X-4 (fail closed, naming the module): the problems of a present `DeployConfig.schedules`, as
 * `schedules.<lane>: <why>` lines (lane names and fixed text only). Empty when absent or valid.
 */
export function scheduleProblems(schedules: unknown): string[] {
  if (schedules === undefined) return [];
  const parsed = DeploySchedulesSchema.safeParse(schedules);
  if (!parsed.success) return ['schedules: not a map of lane names to cron lines (at most 16)'];
  const out: string[] = [];
  for (const [lane, line] of Object.entries(parsed.data)) {
    try {
      parseCron(line);
    } catch (e) {
      out.push(`schedules.${lane}: ${e instanceof CronError ? e.message : 'not a cron line'}`);
    }
  }
  return out;
}

/** True when `DeployConfig.schedules` names at least one lane (else the clock is off). */
export function schedulesOn(s: DeploySchedules | undefined | null): s is DeploySchedules {
  return s !== undefined && s !== null && Object.keys(s).length > 0;
}

/** One app's lane whose schedule is on: every switch of the header merged. */
export interface ScheduledLane {
  app: string;
  lane: string;
  agent: string;
  cron: Cron;
}

/**
 * The (app, lane) pairs whose schedule is on, from the applied configuration and the deployment's
 * `schedules`. A lane without a `schedule` lane in `factory.yaml`, or an app without `schedule` in
 * its triggers, is left out (fail closed). Pure.
 */
export function scheduledLanes(
  config: Pick<EffectiveConfig, 'apps' | 'policy' | 'scanLanes'>,
  schedules: DeploySchedules | undefined | null,
): ScheduledLane[] {
  if (!schedulesOn(schedules)) return [];
  const out: ScheduledLane[] = [];
  for (const [lane, line] of Object.entries(schedules).sort(([a], [b]) => a.localeCompare(b))) {
    const declared = config.scanLanes && Object.hasOwn(config.scanLanes, lane) ? config.scanLanes[lane] : undefined;
    if (declared?.trigger !== 'schedule') continue;
    let cron: Cron;
    try {
      cron = parseCron(line);
    } catch {
      continue; // refused at start (scheduleProblems); never fired
    }
    for (const app of Object.keys(config.apps).sort()) {
      if (!(appTriggers(config, app)?.includes('schedule') ?? false)) continue;
      out.push({ app, lane, agent: declared.agent, cron });
    }
  }
  return out;
}

/**
 * The `scan` input of a `schedule` run, or null (no step): the lane its schedule queued it for
 * (`scheduleOfRun`), still a `schedule` lane of the run's agent in the applied configuration.
 */
export function scheduleScanInput(
  run: Pick<Run, 'app' | 'agent' | 'appCommit'>,
  config: Pick<EffectiveConfig, 'scanLanes'>,
  of: { app: string; lane: string } | null,
): ScanInput | null {
  if (!of || of.app !== run.app) return null;
  const lane = config.scanLanes && Object.hasOwn(config.scanLanes, of.lane) ? config.scanLanes[of.lane] : undefined;
  if (lane?.trigger !== 'schedule' || lane.agent !== run.agent) return null;
  const r = ScanInputSchema.safeParse({
    kind: 'scan',
    app: run.app,
    lane: of.lane,
    agent: run.agent,
    commit: run.appCommit,
    trigger: 'schedule',
    alert: null,
  });
  return r.success ? r.data : null;
}

/**
 * True when the service can run `agent`'s scheduled run: an add-on agent of the pinned security pack
 * (its scan step), or v1.x CUR's `core:context-review` (the service's own curator run, wave 2).
 */
export function scheduleAgentRunnable(config: Pick<EffectiveConfig, 'addOnPacks'>, agent: string): boolean {
  if (agent === CURATOR_AGENT) return true; // v1.x CUR (wave 2)
  return agent.startsWith('security:') && config.addOnPacks?.security !== undefined;
}

export type ClockCtx = Pick<ServiceContext, 'factory' | 'log' | 'clock' | 'routes' | 'sandbox' | 'control'> & {
  config: Pick<ServiceContext['config'], 'deploy'>;
  forge: Pick<Forge, 'defaultBranch'>;
  triggers: Pick<TriggerStore, 'fireSchedule'>;
};

/** What one tick did, for the tests and the operator log (counts only). */
export interface ClockTick {
  fired: number;
  baseline: number;
  skipped: number;
}

/**
 * One clock tick: for each scheduled lane of each app, the latest due time; past the row's
 * `last_fired_at`, one `schedule` run is queued (or, on the first sight, the due time is only
 * recorded). Never throws: a failed lane is logged by code and tried again next tick.
 */
export async function tickSchedules(ctx: ClockCtx): Promise<ClockTick> {
  const out: ClockTick = { fired: 0, baseline: 0, skipped: 0 };
  const config = ctx.factory.current();
  const fire = ctx.triggers.fireSchedule;
  if (!config || !fire) return out;
  const now = ctx.clock.now();
  for (const s of scheduledLanes(config, ctx.config.deploy?.schedules)) {
    try {
      const due = lastDue(s.cron, now);
      if (!due) continue;
      if (!scheduleAgentRunnable(config, s.agent)) {
        ctx.log.warn('schedule.no-agent', { app: s.app, lane: s.lane });
        out.skipped += 1;
        continue;
      }
      if (ctx.control.appKilled && (await ctx.control.appKilled(s.app))) {
        out.skipped += 1;
        continue;
      }
      const run = await scheduleRunFields(ctx, config, s);
      if (!run) {
        out.skipped += 1;
        continue;
      }
      // First sight: record the due time only (no burst when a schedule is switched on).
      const first = await fire.call(ctx.triggers, { app: s.app, lane: s.lane, due, run: null, actor: 'service' });
      if (first !== 'seen') {
        out.baseline += 1;
        continue;
      }
      const r = await fire.call(ctx.triggers, { app: s.app, lane: s.lane, due, run, actor: 'service' });
      if (r === 'seen') continue;
      if (r === 'live') {
        out.skipped += 1;
        ctx.log.info('schedule.live', { app: s.app, lane: s.lane });
        continue;
      }
      out.fired += 1;
      ctx.log.info('schedule.fired', { app: s.app, lane: s.lane, runId: r.runId ?? '' });
    } catch (e) {
      ctx.log.warn('schedule.failed', { app: s.app, lane: s.lane, error: e instanceof Error ? e.name : 'unknown' });
    }
  }
  return out;
}

/** The run fields of a schedule run of `s`, or null when no route or model is allowed now. */
async function scheduleRunFields(
  ctx: ClockCtx,
  config: EffectiveConfig,
  s: ScheduledLane,
): Promise<Parameters<NonNullable<TriggerStore['fireSchedule']>>[0]['run']> {
  const repo = Object.hasOwn(config.apps, s.app) ? config.apps[s.app]?.repo : undefined;
  if (!repo) return null;
  let route: ReturnType<typeof newRunRoute>;
  try {
    route = newRunRoute(ctx, config);
  } catch {
    ctx.log.warn('schedule.no-route', { app: s.app, lane: s.lane });
    return null;
  }
  const modelId = runnerModelId(config);
  if (!modelId) {
    ctx.log.warn('schedule.model-not-allowed', { app: s.app, lane: s.lane });
    return null;
  }
  const delivered = ctx.sandbox.delivers();
  return {
    app: s.app,
    // `Run.lane` records the lane kind: a schedule run is the service's, as an alert run is (nobody
    // accepts it). Its lane name is `schedules.lane` (`scheduleOfRun`), the scan input's.
    lane: 'maintenance',
    agent: s.agent,
    route: route.route,
    spendNote: route.spendNote,
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: (await ctx.forge.defaultBranch(repo)).sha,
  };
}
