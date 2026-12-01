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
//
// Decision 59 (record-only, `BUDGET_ENFORCE` false, the default): the factory records calls,
// tokens and dollars (dollars only where a price row is given) per run and month, and nothing here
// stops, holds or refuses work. `mayStart` always answers yes; `preflight` refuses only what is not a
// budget rule (`route-unknown`), its budget rules are `warnings` and "Needs you" lines; the meter
// admits past the caps with a `budget.warning`; the notices still go out at 80% and 100% (logged as
// `budget.warning` too); the sweep releases every held run (only a provider's own refusal holds one
// now: the provider's spend limit is the hard stop). `enforce: true` (tests only) is v0.7's path.
import {
  type Actor,
  BUDGET_QUEUE_DAYS,
  type BudgetNoticeKind,
  type ConfigView,
  type DeployConfig,
  type EffectiveConfig,
  fromMicros,
  highestRow,
  isKeyRoute,
  type MeterMode,
  type ModelProvider,
  type NewModelCall,
  tierPriced,
  toMicros,
} from '@asf/api';
import type { Clock, Refusal, UsageRecord } from '@asf/seams';
import type { Budget, RunFacts, ServiceLogger } from '../context.js';
import { BUDGET_ENFORCE, PREFLIGHT_ALWAYS_REFUSES } from './enforce.js';
import { configRoute, MONTH_LINE, meterModeOf } from './facts.js';
import { type BudgetStore, errorName, type LedgerCore, LedgerMeter, type MeterEnd } from './ledger.js';
import { dayPeriod, type MonthLevel, mayStart, monthLevel, monthPeriod, resumeOrder } from './month.js';
import { type Notice, noticesDue } from './notices.js';
import { preflight } from './preflight.js';
import { recordCallPrice, recordUnrecordedPrice } from './price.js';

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
  /** False: the notice reports; no start is held or refused for it (decision 59). */
  enforced: boolean;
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
  /** Review fix W3: how long one month load may take before it is given up (default 60 s). */
  refreshTimeoutMs?: number;
  /**
   * Review fix S4: how long after its admit an admitted call with no record, of a step no longer
   * running, waits before the sweep charges it. Default 2 minutes.
   */
  admissionGraceMs?: number;
  /**
   * Decision 59: `BUDGET_ENFORCE` (false: record and warn only). Tests of the kept v0.7 path set
   * true; wiring never sets it.
   */
  enforce?: boolean;
}

/** The budget with what wiring, the run and the doors use beyond the contract. */
export interface LedgerBudget extends Budget {
  meterFor(step: { runId: string | null; stepId: string }): LedgerMeter;
  /** Loads the month from the store now (service start; `sweep` does it too). */
  refresh(now?: Date): Promise<void>;
  /**
   * "Needs you" lines (a provider check older than 35 days; record-only: every budget rule
   * `preflight` would have refused, as a warning); none stop a start.
   */
  needsYou(now?: Date): string[];
  /**
   * Decision 59: the budget rules `preflight` reports and does not refuse (the provider limit and
   * tier against the month, a shared key, a missing account, prices, month or run cap). Empty with
   * enforcement on (they are refusals then).
   */
  warnings(now?: Date): Refusal[];
  /**
   * Logs `budget.warning {kind: 'preflight', rule}` for each warning not logged since it last
   * changed (service start, and every sweep). Returns the rules logged now.
   */
  warnPreflight(now?: Date): string[];
  /**
   * Count mode (review fix S3/C4): one step's harness-reported dollars, triage included, capped at
   * the step's stored calls × the highest `maxCallUsd`, stored once per step (evidence; never
   * `spend_usd`) and added to the in-memory month and day at once.
   */
  addReported(step: { runId: string | null; stepId: string }, usd: number): Promise<void>;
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

/** A month load took longer than `refreshTimeoutMs` (review fix W3). */
export class MonthLoadTimeout extends Error {
  override readonly name = 'MonthLoadTimeout';
  constructor() {
    super('the month did not load in time');
  }
}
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
  /** Review fix C11: notices recorded as sent whose delivery threw; every sweep tries them again. */
  const undelivered: SentNotice[] = [];
  let month: MonthSnapshot | null = null;
  let loading: Promise<void> | null = null;
  /** Review fix C12: what this process stored while a load was in flight, added to the loaded month. */
  let inflight: { micros: bigint; reported: bigint } | null = null;
  let generation = 0;
  const refreshTimeoutMs = o.refreshTimeoutMs ?? 60_000;
  const graceMs = o.admissionGraceMs ?? 2 * 60 * 1000;
  const enforce = o.enforce ?? BUDGET_ENFORCE;
  /** The preflight warnings last logged (`warnPreflight`), as `rule` keys. */
  let warnedRules = '';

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
    enforce,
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
    // A load in flight may or may not see this write: it is added after the load too (an
    // over-count until the next load, never an under-count).
    if (inflight) {
      inflight.micros += micros;
      inflight.reported += reported;
    }
    if (!month || month.period !== monthPeriod(at)) return;
    month.micros += micros;
    month.reportedMicros += reported;
    // Review fix C6: the day holds reported dollars too, so count mode's day notice can fire.
    if (month.day === dayPeriod(at)) month.dayMicros += micros + reported;
    else month = { ...month, day: dayPeriod(at), dayMicros: micros + reported };
  }

  async function refresh(at: Date = now()): Promise<void> {
    if (loading) return loading;
    inflight = { micros: 0n, reported: 0n };
    const gen = ++generation;
    let timer: NodeJS.Timeout | undefined;
    // Review fix W3: a hung load (a stalled database) gives up after `refreshTimeoutMs`, so the
    // next start or sweep loads again instead of waiting on it forever; a late answer is dropped.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MonthLoadTimeout()), refreshTimeoutMs);
      timer.unref?.();
    });
    const load = (async () => {
      const s = await c().store.monthSpend(at);
      if (gen !== generation) return;
      const extra = inflight ?? { micros: 0n, reported: 0n };
      month = {
        period: monthPeriod(at),
        day: dayPeriod(at),
        micros: s.micros + extra.micros,
        reportedMicros: s.reportedMicros + extra.reported,
        dayMicros: s.dayMicros + extra.micros + extra.reported,
        loadedAt: Date.now(),
      };
    })();
    loading = Promise.race([load, timeout]).finally(() => {
      clearTimeout(timer);
      if (gen === generation) {
        generation += 1; // a load that answers after this is dropped
        inflight = null;
        loading = null;
      }
    });
    load.catch(() => undefined);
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

  /** `checkPreflight` split by decision 59: budget rules refuse only with enforcement on. */
  function split(at: Date): { refusals: Refusal[]; warnings: Refusal[]; needsYou: string[] } {
    const r = checkPreflight(at);
    if (enforce) return { refusals: r.refusals, warnings: [], needsYou: r.needsYou };
    const refusals = r.refusals.filter((x) => PREFLIGHT_ALWAYS_REFUSES.includes(x.rule));
    const warnings = r.refusals.filter((x) => !PREFLIGHT_ALWAYS_REFUSES.includes(x.rule));
    return {
      refusals,
      warnings,
      needsYou: [...warnings.map((w) => `${w.message} (recorded, not enforced)`), ...r.needsYou],
    };
  }

  const budget: LedgerBudget = {
    preflight(): Refusal[] {
      return split(now()).refusals;
    },

    needsYou(at = now()): string[] {
      return split(at).needsYou;
    },

    warnings(at = now()): Refusal[] {
      return split(at).warnings;
    },

    warnPreflight(at = now()): string[] {
      const rules = split(at).warnings.map((w) => w.rule);
      const key = rules.join(',');
      if (key === warnedRules) return [];
      warnedRules = key;
      for (const rule of rules) c().log.warn('budget.warning', { kind: 'preflight', rule, enforced: false });
      return rules;
    },

    mayStart(run: RunFacts, at: Date) {
      if (run.route === 'seat') return { ok: true };
      // Decision 59: nothing of ours stops a start; the month and the prices are recorded only.
      if (!enforce) return { ok: true };
      const conf = cfg();
      const prices = conf?.models.prices;
      if (!conf || !prices || !tierPriced(prices, run.modelId)) return { ok: false, reason: 'unpriced' };
      const monthly = conf.models.monthlyBudgetUsd;
      if (monthly === undefined) return { ok: false, reason: 'budget' };
      // Review fix C3: a month not known (never loaded, stale, a new month not yet loaded) is its
      // own answer: the start waits and is asked again; it is never read as 100%.
      const m = knownMonth(at);
      if (!m) return { ok: false, reason: 'month-unknown' };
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
      if (enforce && mode === 'usage' && Object.keys(prices).length === 0) throw new Error('no price table');
      return fromMicros(recordCallPrice(r, prices, mode, conf.commit, enforce).micros);
    },

    async addReported(step, usd: number): Promise<void> {
      if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return; // a claim of $0 (or less) changes nothing
      const prices = cfg()?.models.prices;
      if (!prices || Object.keys(prices).length === 0) {
        c().log.warn('budget.reported_unpriced', { stepId: step.stepId });
        return;
      }
      // Review fix S3: a fooled or forged harness result cannot push the month further than the
      // step's own calls could have cost: its stored calls × the highest `maxCallUsd`.
      const { calls } = await c().store.spendOf({ stepId: step.stepId });
      const cap = BigInt(calls) * toMicros(highestRow(prices).maxCallUsd);
      const claimed = usd >= 1e6 ? cap : toMicros(usd);
      const micros = claimed < cap ? claimed : cap;
      if (micros <= 0n) return;
      if (claimed > cap) c().log.warn('budget.reported_capped', { stepId: step.stepId, calls });
      const { added } = await c().store.setStepReported(step.stepId, micros, now());
      if (added) grow(0n, micros);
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
      await step(log, 'admissions', () => chargeUnclosed(at));
      try {
        await refresh(at);
      } catch (e) {
        log.error('budget.refresh_failed', { error: errorName(e) });
      }
      await step(log, 'warnings', async () => void budget.warnPreflight(at));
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

  /**
   * Review fix S4: calls admitted (and written at admit) that no record and no close ever stored,
   * of steps no longer running: a crash mid-step, or a close write that failed in a process that
   * then stopped. Each is stored unpriced at the highest `maxCallUsd` (usage mode; count mode $0,
   * still a call), as `Meter.close` would have: no call closes for free across a restart.
   */
  async function chargeUnclosed(at: Date): Promise<void> {
    const open = await c().store.unclosedAdmissions({ olderThan: new Date(at.getTime() - graceMs), limit: 500 });
    if (open.length === 0) return;
    const conf = cfg();
    const prices = conf?.models.prices ?? {};
    const commit = conf?.commit ?? '';
    let charged = 0;
    for (const a of open) {
      if (enforce && a.mode === 'usage' && Object.keys(prices).length === 0) {
        c().log.error('budget.admission_unpriced', { stepId: a.stepId, seq: a.seq });
        continue;
      }
      // Record-only with no price table: still stored (a call), at $0.
      const price = recordUnrecordedPrice(prices, a.mode, commit, enforce);
      const call: NewModelCall = {
        runId: a.runId,
        stepId: a.stepId,
        seq: a.seq,
        model: null,
        provider: null,
        status: 0,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
        micros: price.micros,
        priced: false,
        priceRef: price.priceRef,
        drift: false,
      };
      const { added } = await c().store.addCall(call);
      if (added) {
        grow(call.micros, 0n);
        charged += 1;
      }
    }
    if (charged > 0) c().log.warn('budget.admissions_charged', { calls: charged });
  }

  async function sendNotices(at: Date): Promise<void> {
    // Review fix C11: a notice recorded as sent but not delivered is tried again, never dropped.
    for (const n of undelivered.splice(0)) await deliver(n);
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
      const monthSpentUsd = fromMicros(spentOf(month));
      // Decision 59: the notice is the warning; nothing is held for it.
      if (!enforce) {
        c().log.warn('budget.warning', {
          kind: n.kind,
          period: n.period,
          monthSpentUsd,
          monthlyBudgetUsd: k.monthly,
          enforced: false,
        });
      }
      await deliver({
        ...n,
        monthSpentUsd,
        monthlyBudgetUsd: k.monthly,
        counted: modeOf(k.conf.models.provider) === 'usage' && month.reportedMicros === 0n,
        line: MONTH_LINE,
        enforced: enforce,
      });
    }
  }

  async function deliver(n: SentNotice): Promise<void> {
    try {
      await o.onNotice?.(n);
    } catch (e) {
      undelivered.push(n);
      c().log.error('budget.notice_undelivered', { kind: n.kind, period: n.period, error: errorName(e) });
    }
  }

  /** Takes queued runs out of the budget queue, person-accepted first by accept time, while they may start. */
  async function resume(at: Date): Promise<void> {
    const queued = await c().store.budgetQueued();
    if (queued.length === 0) return;
    const conf = cfg();
    const route = conf ? configRoute(conf) : null;
    // Decision 59: the month holds nothing. A run held now was held by the provider's own refusal
    // (a spend-limit answer, `answer-budget`): it goes back to the queue at the next sweep, and the
    // provider answers again (its retries are bounded by the run's attempts).
    const keyed = enforce && route !== null && isKeyRoute(route);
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
