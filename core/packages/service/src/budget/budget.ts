// `createBudget` (plan-v0.7 3.2 to 3.4, §5 `Budget`; inv-58, inv-60, inv-61, inv-68): the ledger's
// meters, the month, the notices, the budget queue and the provider-limit check, over the store.
//
// `preflight` and `mayStart` are synchronous (the contract), so the month they read is held in
// memory: loaded from the store (`refresh`, and every `sweep`) and grown by every call this
// process stores. It fails closed: a month never loaded, older than `snapshotMaxAgeMs` or of
// another UTC month refuses every key-route start with `budget` (and starts a reload); the budget
// queue (`sweep`) lets such a run go once the month is known again.
//
// The month is the stored calls' dollars plus the harness-reported dollars of count-mode runs
// (3.3: "reported, not counted"). Both only grow, and the sum never lowers the counted part
// (inv-58); in count mode the stop is the provider limit at the cap (3.4), checked by `preflight`.
import {
  type Actor,
  BUDGET_QUEUE_DAYS,
  type BudgetNoticeKind,
  type ConfigView,
  type DeployConfig,
  type EffectiveConfig,
  fromMicros,
  isKeyRoute,
  type MeterMode,
  type ModelProvider,
  type NewModelCall,
  priceCall,
  tierPriced,
  toMicros,
} from '@asf/api';
import type { Clock, Refusal, UsageRecord } from '@asf/seams';
import type { Budget, RunFacts, ServiceLogger } from '../context.js';
import { configRoute, MONTH_LINE, meterModeOf } from './facts.js';
import { type BudgetStore, errorName, type LedgerCore, LedgerMeter, type MeterEnd } from './ledger.js';
import { dayPeriod, type MonthLevel, mayStart, monthLevel, monthPeriod, resumeOrder } from './month.js';
import { type Notice, noticesDue } from './notices.js';
import { preflight } from './preflight.js';

/** What the budget reads of the service (a `ServiceContext` fits). */
export interface BudgetContext {
  store: BudgetStore;
  factory: { current(): EffectiveConfig | null };
  config: { deploy?: DeployConfig };
  log: ServiceLogger;
  clock: Pick<Clock, 'now'>;
}

/** A notice the store recorded as sent (`putNotice` true), for the doors (V7-8). */
export interface SentNotice extends Notice {
  monthSpentUsd: number;
  monthlyBudgetUsd: number;
  /** False in count mode: the month is the harness-reported sum, "reported, not counted". */
  counted: boolean;
  /** The line to change (named by the 100% notice). */
  line: string;
}

export interface BudgetOptions {
  /** Day notice threshold, percent of the month (cost: 10 for Solo and Startup). Default 10. */
  dayNoticePct?: number;
  /** How old the in-memory month may be before a start refuses (fail closed). Default 10 minutes. */
  snapshotMaxAgeMs?: number;
  /** A step the meter ended (a cap refusal or drift): the run's kill path (V7-6). */
  onEnded?: (e: MeterEnd) => void;
  /** A notice sent once (per month and kind, per day for `day`): to every door (V7-8). */
  onNotice?: (n: SentNotice) => Promise<void> | void;
}

/** The budget with what wiring, the run and the doors use beyond the contract. */
export interface LedgerBudget extends Budget {
  meterFor(step: { runId: string | null; stepId: string }): LedgerMeter;
  /** Loads the month from the store now (service start; `sweep` does it too). */
  refresh(now?: Date): Promise<void>;
  /** "Needs you" lines (a provider check older than 35 days); none stop a start. */
  needsYou(now?: Date): string[];
  /** Count mode: harness-reported dollars, as evidence (`runs.reported_usd`), never `spend_usd`. */
  addReported(runId: string, usd: number): Promise<void>;
  /** `ConfigView.budget`: null on `seat` (uncounted) or with no applied config. */
  view(now?: Date): ConfigView['budget'];
  /** Listeners for steps the meter ended (the kill path); returns the unsubscribe. */
  onEnded(fn: (e: MeterEnd) => void): () => void;
  /** Steps ended so far by this process (newest last). */
  readonly ended: readonly MeterEnd[];
}

interface MonthSnapshot {
  period: string;
  day: string;
  micros: bigint;
  reportedMicros: bigint;
  dayMicros: bigint;
  loadedAt: number;
}

const ACTOR: Actor = 'service';
const DAY_MS = 24 * 60 * 60 * 1000;

export function createBudget(ctx: BudgetContext | (() => BudgetContext), o: BudgetOptions = {}): LedgerBudget {
  const c = typeof ctx === 'function' ? ctx : () => ctx;
  const dayNoticePct = o.dayNoticePct ?? 10;
  const maxAge = o.snapshotMaxAgeMs ?? 10 * 60 * 1000;
  const listeners = new Set<(e: MeterEnd) => void>();
  if (o.onEnded) listeners.add(o.onEnded);
  const ended: MeterEnd[] = [];
  const meters = new Map<string, LedgerMeter>();
  const locks = new Map<string, Promise<unknown>>();
  const pending: NewModelCall[] = [];
  const sent = new Set<string>();
  let month: MonthSnapshot | null = null;
  let loading: Promise<void> | null = null;

  const now = () => c().clock.now();
  const cfg = () => c().factory.current();
  const deploy = () => c().config.deploy;
  const modeOf = (provider: ModelProvider): MeterMode => meterModeOf(deploy(), provider);

  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    locks.set(key, tail);
    void tail.then(() => {
      if (locks.get(key) === tail) locks.delete(key);
    });
    return next;
  };

  const core: LedgerCore = {
    get store() {
      return c().store;
    },
    get log() {
      return c().log;
    },
    config: cfg,
    triageMode: () => {
      const conf = cfg();
      return conf ? modeOf(conf.models.provider) : 'count';
    },
    serial,
    added: (micros) => grow(micros, 0n),
    ended: (e) => {
      ended.push(e);
      for (const fn of listeners) {
        try {
          fn(e);
        } catch (err) {
          c().log.error('budget.on_ended_failed', { stepId: e.stepId, error: errorName(err) });
        }
      }
    },
    pending: (call) => pending.push(call),
    closed: (m) => {
      if (meters.get(m.stepId) === m) meters.delete(m.stepId);
    },
  };

  /** A call or a report this process stored: the in-memory month grows (a stale one is left to reload). */
  function grow(micros: bigint, reported: bigint): void {
    const at = now();
    if (!month || month.period !== monthPeriod(at)) return;
    month.micros += micros;
    month.reportedMicros += reported;
    if (month.day === dayPeriod(at)) month.dayMicros += micros;
    else month = { ...month, day: dayPeriod(at), dayMicros: micros };
  }

  async function refresh(at: Date = now()): Promise<void> {
    if (loading) return loading;
    loading = (async () => {
      try {
        const s = await c().store.monthSpend(at);
        month = {
          period: monthPeriod(at),
          day: dayPeriod(at),
          micros: s.micros,
          reportedMicros: s.reportedMicros,
          dayMicros: s.dayMicros,
          loadedAt: Date.now(),
        };
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  /** The month known for `at`, or null (never loaded, stale, another month): fail closed. */
  function knownMonth(at: Date): MonthSnapshot | null {
    if (!month || month.period !== monthPeriod(at) || Date.now() - month.loadedAt > maxAge) {
      refresh(at).catch((e) => c().log.error('budget.refresh_failed', { error: errorName(e) }));
      return null;
    }
    return month;
  }

  const spentOf = (m: MonthSnapshot) => m.micros + m.reportedMicros;

  function keyConfig(): { conf: EffectiveConfig; monthly: number | undefined } | null {
    const conf = cfg();
    if (!conf) return null;
    const route = configRoute(conf);
    if (route === null || !isKeyRoute(route)) return null;
    return { conf, monthly: conf.models.monthlyBudgetUsd };
  }

  function levelNow(at: Date): MonthLevel | null {
    const k = keyConfig();
    if (!k || k.monthly === undefined) return null;
    const m = knownMonth(at);
    return m ? monthLevel(spentOf(m), k.monthly) : null;
  }

  const budget: LedgerBudget = {
    preflight(): Refusal[] {
      return checkPreflight(now()).refusals;
    },

    needsYou(at = now()): string[] {
      return checkPreflight(at).needsYou;
    },

    mayStart(run: RunFacts, at: Date) {
      if (run.route === 'seat') return { ok: true };
      const conf = cfg();
      const prices = conf?.models.prices;
      if (!conf || !prices || !tierPriced(prices, run.modelId)) return { ok: false, reason: 'unpriced' };
      const monthly = conf.models.monthlyBudgetUsd;
      if (monthly === undefined) return { ok: false, reason: 'budget' };
      const m = knownMonth(at);
      if (!m) return { ok: false, reason: 'budget' };
      const what =
        run.kind === 'run' ? { kind: 'run' as const, startClass: run.startClass } : { kind: 'step' as const };
      return mayStart(what, { spentMicros: spentOf(m), monthlyBudgetUsd: monthly }, true);
    },

    meterFor(step): LedgerMeter {
      const have = meters.get(step.stepId);
      if (have && have.runId === step.runId) return have;
      const conf = cfg();
      const prices = conf?.models.prices;
      const meter = new LedgerMeter(
        core,
        step.runId,
        step.stepId,
        conf && prices ? { prices, commit: conf.commit } : null,
      );
      meters.set(step.stepId, meter);
      return meter;
    },

    price(r: UsageRecord, _at: Date): number {
      const conf = cfg();
      if (!conf) throw new Error('no applied config');
      const mode = modeOf(conf.models.provider);
      const prices = conf.models.prices ?? {};
      if (mode === 'usage' && Object.keys(prices).length === 0) throw new Error('no price table');
      return fromMicros(priceCall(r, prices, mode, conf.commit).micros);
    },

    async addReported(runId: string, usd: number): Promise<void> {
      if (!Number.isFinite(usd) || usd <= 0) return; // a claim of $0 (or less) changes nothing
      const micros = toMicros(usd);
      await c().store.addReportedUsd(runId, micros);
      grow(0n, micros);
    },

    refresh,

    async sweep(at: Date): Promise<void> {
      const log = c().log;
      for (const call of pending.splice(0)) {
        try {
          const { added } = await c().store.addCall(call);
          if (added) grow(call.micros, 0n);
        } catch (e) {
          pending.push(call);
          log.error('budget.pending_write_failed', { stepId: call.stepId, seq: call.seq, error: errorName(e) });
        }
      }
      try {
        await refresh(at);
      } catch (e) {
        log.error('budget.refresh_failed', { error: errorName(e) });
      }
      await step(log, 'notices', () => sendNotices(at));
      await step(log, 'expire', async () => {
        const gone = await c().store.expireBudgetQueued({
          olderThan: new Date(at.getTime() - BUDGET_QUEUE_DAYS * DAY_MS),
          actor: ACTOR,
        });
        if (gone.length > 0) log.info('budget.queue_expired', { runs: gone.length });
      });
      await step(log, 'resume', () => resume(at));
    },

    view(at = now()): ConfigView['budget'] {
      const conf = cfg();
      if (!conf) return null;
      const route = configRoute(conf);
      if (route === null || !isKeyRoute(route)) return null;
      const account = deploy()?.modelAccount;
      const mode = modeOf(conf.models.provider);
      const m = month && month.period === monthPeriod(at) ? month : null;
      return {
        route,
        meterMode: mode,
        monthlyBudgetUsd: conf.models.monthlyBudgetUsd ?? null,
        monthSpentUsd: m ? fromMicros(spentOf(m)) : 0,
        monthCounted: mode === 'usage' && (m === null || m.reportedMicros === 0n),
        providerLimitUsd: account?.spendLimitUsd ?? null,
        tierUsd: account?.tierUsd ?? null,
        checkedOn: account?.checkedOn ?? null,
        prices: Object.entries(conf.models.prices ?? {})
          .slice(0, 50)
          .map(([model, row]) => ({ model, ...row })),
      };
    },

    onEnded(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    ended,
  };

  function checkPreflight(at: Date): { refusals: Refusal[]; needsYou: string[] } {
    const conf = cfg();
    if (!conf) return { refusals: [], needsYou: [] }; // no config: no run starts anyway
    const route = configRoute(conf);
    if (route === null) {
      return {
        refusals: [{ rule: 'route-unknown', message: 'models.provider and models.plan name no model route.' }],
        needsYou: [],
      };
    }
    if (!isKeyRoute(route)) return { refusals: [], needsYou: [] }; // seat: nothing to check until V7-11
    const refusals: Refusal[] = [];
    const monthly = conf.models.monthlyBudgetUsd;
    if (monthly === undefined) {
      refusals.push({ rule: 'budget-missing', message: 'models.monthlyBudgetUsd is required on a key route.' });
    }
    if (!conf.models.prices || Object.keys(conf.models.prices).length === 0) {
      refusals.push({ rule: 'prices-missing', message: 'models.prices is required on a key route.' });
    }
    if (conf.runner.limits?.maxBudgetUsd === undefined) {
      refusals.push({ rule: 'run-budget-missing', message: 'runner.limits.maxBudgetUsd is required on a key route.' });
    }
    const account = deploy()?.modelAccount;
    if (!account) {
      refusals.push({
        rule: 'provider-account-missing',
        message: 'modelAccount (provider spend limit, tier, check date) is required on a key route.',
      });
      return { refusals, needsYou: [] };
    }
    if (monthly === undefined) return { refusals, needsYou: [] };
    const r = preflight({ mode: modeOf(conf.models.provider), monthlyBudgetUsd: monthly, account, now: at });
    return { refusals: [...refusals, ...r.refusals], needsYou: r.needsYou };
  }

  async function sendNotices(at: Date): Promise<void> {
    const k = keyConfig();
    if (!k || k.monthly === undefined || !month || month.period !== monthPeriod(at)) return;
    const due = noticesDue({
      at,
      monthSpentMicros: spentOf(month),
      daySpentMicros: month.day === dayPeriod(at) ? month.dayMicros : 0n,
      monthlyBudgetUsd: k.monthly,
      dayNoticePct,
      sent: [...sent].map(parseKey),
    });
    for (const n of due) {
      const inserted = await c().store.putNotice({ period: n.period, kind: n.kind, actor: ACTOR });
      sent.add(noticeKey(n));
      if (!inserted) continue; // another caller sent it (inv-60: one per period and kind)
      await o.onNotice?.({
        ...n,
        monthSpentUsd: fromMicros(spentOf(month)),
        monthlyBudgetUsd: k.monthly,
        counted: modeOf(k.conf.models.provider) === 'usage' && month.reportedMicros === 0n,
        line: MONTH_LINE,
      });
    }
  }

  /** Takes queued runs out of the budget queue, person-accepted first by accept time, while they may start. */
  async function resume(at: Date): Promise<void> {
    const queued = await c().store.budgetQueued();
    if (queued.length === 0) return;
    const conf = cfg();
    const route = conf ? configRoute(conf) : null;
    const keyed = route !== null && isKeyRoute(route);
    const level = keyed ? levelNow(at) : null;
    if (keyed && level === null) return; // the month is not known: hold everything
    const order = resumeOrder(
      queued.map((q) => ({ id: q.runId, startClass: q.startClass, acceptedAt: q.acceptedAt, queuedAt: q.queuedAt })),
    );
    for (const q of order) {
      const go = !keyed || level === 'under' || (level === 'p80' && q.startClass !== 'background');
      if (!go) continue;
      try {
        await c().store.setBudgetHold(q.id, { held: false, startClass: q.startClass, actor: ACTOR });
      } catch (e) {
        c().log.warn('budget.resume_failed', { runId: q.id, error: errorName(e) });
      }
    }
  }

  return budget;
}

async function step(log: ServiceLogger, what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    log.error('budget.sweep_failed', { part: what, error: errorName(e) });
  }
}

const noticeKey = (n: Notice) => `${n.period}|${n.kind}`;
function parseKey(k: string): Notice {
  const [period, kind] = k.split('|') as [string, BudgetNoticeKind];
  return { period, kind };
}
