// v0.7 key-route queries (plan-v0.7 §5, §6; migrations/20261206000000000_key_route.sql): a run's
// meter facts, one row per model call with the run's sums kept beside it, the month's dollars, the
// once-only budget notices, the budget queue and the credential leases (names and hosts only).
// Dollars move as integer micro-dollars (`bigint`) and are written to the `numeric(12,6)` columns
// as exact decimal strings, so no float ever rounds a stored sum. Every sum is added in SQL on the
// locked row, so concurrent writers never lose an update.
import {
  type Actor,
  BUDGET_NOTICE_KINDS,
  type BudgetNoticeKind,
  type BudgetQueuedRun,
  type CredentialLease,
  canMoveItem,
  DeniedHostSchema,
  type ItemState,
  METER_MODES,
  type MeterMode,
  MODEL_CALLS_OF_MAX,
  type ModelCall,
  type MonthSpend,
  type NewModelCall,
  type RunMeter,
  START_CLASSES,
  type StartClass,
  StoreConflictError,
  type StoreQueries,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';
import { moveRunIn } from './runs.js';

type KeyRouteQueries = Pick<
  StoreQueries,
  | 'setRunMeter'
  | 'addCall'
  | 'spendOf'
  | 'addReportedUsd'
  | 'setStepReported'
  | 'admitCall'
  | 'unclosedAdmissions'
  | 'monthSpend'
  | 'putNotice'
  | 'noticesOf'
  | 'modelCallsOf'
  | 'setBudgetHold'
  | 'budgetQueued'
  | 'expireBudgetQueued'
  | 'issueLease'
  | 'endLeases'
>;

/** The v0.7 queries bound to `db`. */
export function keyRouteQueries(db: Db): KeyRouteQueries {
  return {
    setRunMeter: (runId, m) => setRunMeter(db, runId, m),
    addCall: (c) => addCall(db, c),
    spendOf: (of) => spendOf(db, of),
    addReportedUsd: (runId, micros) => addReportedUsd(db, runId, micros),
    setStepReported: (stepId, micros, at) => setStepReported(db, stepId, micros, at),
    admitCall: (a) => admitCall(db, a),
    unclosedAdmissions: (i) => unclosedAdmissions(db, i),
    monthSpend: (at) => monthSpend(db, at),
    putNotice: (n) => putNotice(db, n),
    noticesOf: (month) => noticesOf(db, month),
    modelCallsOf: (stepId) => modelCallsOf(db, stepId),
    setBudgetHold: (runId, h) => setBudgetHold(db, runId, h),
    budgetQueued: () => budgetQueued(db),
    expireBudgetQueued: (i) => expireBudgetQueued(db, i),
    issueLease: (l) => issueLease(db, l),
    endLeases: (stepId) => endLeases(db, stepId),
  };
}

// ---- micro-dollars ↔ numeric(12,6) ----

const SCALE = 1_000_000n;
/** The largest value a `numeric(12,6)` column holds, in micro-dollars ($999,999.999999). */
export const MAX_COLUMN_MICROS = 999_999_999_999n;
const INT_MAX = 2_147_483_647;

/** Exact decimal text of non-negative micro-dollars, for a `numeric(12,6)` parameter. */
export function microsToUsd(micros: bigint): string {
  return `${micros / SCALE}.${(micros % SCALE).toString().padStart(6, '0')}`;
}

/** Micro-dollars of a `numeric` value as node-postgres returns it (a decimal string); exact. */
export function usdToMicros(v: unknown): bigint {
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(String(v ?? '0'));
  if (!m) throw new Error('store: a numeric column did not read as a decimal');
  // `numeric(12,6)` and its sums carry at most six places; anything past them is cut, never rounded up.
  const micros = BigInt(m[2] ?? '0') * SCALE + BigInt((m[3] ?? '').padEnd(6, '0').slice(0, 6) || '0');
  return m[1] === '-' ? -micros : micros;
}

function checkMicros(code: 'call' | 'spend', micros: unknown, what: string): bigint {
  if (typeof micros !== 'bigint' || micros < 0n || micros > MAX_COLUMN_MICROS) {
    throw new StoreInputError(code, `${what} must be bigint micro-dollars in 0..${MAX_COLUMN_MICROS}`);
  }
  return micros;
}

function checkDate(code: 'spend' | 'notice', d: unknown, what: string): Date {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new StoreInputError(code, `${what} must be a date`);
  return d;
}

// ---- the run's meter facts (inv-67) ----

function checkMeter(m: RunMeter): void {
  if (m === null || typeof m !== 'object') throw new StoreInputError('meter', 'meter must be an object');
  if (!(METER_MODES as readonly string[]).includes(m.meterMode)) {
    throw new StoreInputError('meter', 'unknown meter mode');
  }
  if (!(START_CLASSES as readonly string[]).includes(m.startClass)) {
    throw new StoreInputError('meter', 'unknown start class');
  }
  if (
    m.budgetUsd !== null &&
    !(typeof m.budgetUsd === 'number' && Number.isFinite(m.budgetUsd) && m.budgetUsd > 0 && m.budgetUsd < 1e6)
  ) {
    throw new StoreInputError('meter', 'budgetUsd must be a positive number below 1e6, or null');
  }
  if (m.budgetUsd !== null && Math.round(m.budgetUsd * 1e6) < 1) {
    throw new StoreInputError('meter', 'budgetUsd must be at least one micro-dollar');
  }
  if (m.callCap !== null && !(Number.isSafeInteger(m.callCap) && m.callCap > 0 && m.callCap <= INT_MAX)) {
    throw new StoreInputError('meter', 'callCap must be a positive integer, or null');
  }
  // The database's `runs_count_has_cap` and `runs_usage_has_budget`, refused here with a code.
  if (m.meterMode === 'count' && m.callCap === null) throw new StoreInputError('meter', 'count mode needs a call cap');
  if (m.meterMode === 'usage' && m.budgetUsd === null) throw new StoreInputError('meter', 'usage mode needs a budget');
}

function budgetMicros(usd: number | null): bigint | null {
  return usd === null ? null : BigInt(Math.round(usd * 1e6));
}

export async function setRunMeter(db: Db, runId: string, m: RunMeter): Promise<void> {
  checkMeter(m);
  if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
  const budget = budgetMicros(m.budgetUsd);
  await db.atomic(async (t) => {
    const rows = await t.query<{
      route: string;
      meter_mode: string | null;
      start_class: string | null;
      budget_usd: string | null;
      call_cap: number | null;
    }>('SELECT route, meter_mode, start_class, budget_usd, call_cap FROM runs WHERE id = $1 FOR NO KEY UPDATE', [
      runId,
    ]);
    const run = rows[0];
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    if (run.route === 'seat') throw new StoreConflictError('state', 'a seat run is not metered');
    const storedBudget = run.budget_usd === null ? null : usdToMicros(run.budget_usd);
    if (run.meter_mode !== null) {
      // Set once: the same facts again are a no-op, any other is refused (inv-67).
      const same =
        run.meter_mode === m.meterMode &&
        run.start_class === m.startClass &&
        storedBudget === budget &&
        (run.call_cap === null ? null : Number(run.call_cap)) === m.callCap;
      if (!same) throw new StoreConflictError('state', "the run's meter facts are already set");
      return;
    }
    // A budget-queued run may carry its class already (`setBudgetHold`); it must be the same one.
    if (run.start_class !== null && run.start_class !== m.startClass) {
      throw new StoreConflictError('state', "the run's start class is already set");
    }
    await t.query(
      'UPDATE runs SET meter_mode = $2, start_class = $3, budget_usd = $4::numeric, call_cap = $5 WHERE id = $1',
      [runId, m.meterMode, m.startClass, budget === null ? null : microsToUsd(budget), m.callCap],
    );
  });
}

// ---- one row per call (inv-58, inv-61) ----

/** The migration's shape checks on `model_calls`, refused here first with a code. */
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,127}$/;
const PRICE_REF = /^[0-9a-f]{40,64}:/;

function count(v: unknown, what: string): number | null {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
    throw new StoreInputError('call', `${what} must be a non-negative integer or null`);
  }
  return v;
}

function checkCall(c: NewModelCall): void {
  if (c === null || typeof c !== 'object') throw new StoreInputError('call', 'a call must be an object');
  if (c.runId !== null && (typeof c.runId !== 'string' || !isUuid(c.runId))) {
    throw new StoreInputError('call', 'runId must be a run id or null');
  }
  if (typeof c.stepId !== 'string' || !isUuid(c.stepId)) throw new StoreInputError('call', 'stepId must be a step id');
  if (!Number.isSafeInteger(c.seq) || c.seq < 1 || c.seq > INT_MAX) {
    throw new StoreInputError('call', 'seq must be a positive integer');
  }
  if (c.model !== null && (typeof c.model !== 'string' || !MODEL.test(c.model))) {
    throw new StoreInputError('call', 'model must be a model id or null');
  }
  if (c.provider !== null && (typeof c.provider !== 'string' || !PROVIDER.test(c.provider))) {
    throw new StoreInputError('call', 'provider must be a provider name or null');
  }
  if (!Number.isInteger(c.status) || c.status < 0 || c.status > 599) {
    throw new StoreInputError('call', 'status must be an integer in 0..599');
  }
  const counts = [
    count(c.input, 'input'),
    count(c.output, 'output'),
    count(c.cacheRead, 'cacheRead'),
    count(c.cacheWrite, 'cacheWrite'),
  ];
  checkMicros('call', c.micros, 'micros');
  if (typeof c.priced !== 'boolean') throw new StoreInputError('call', 'priced must be a boolean');
  if (typeof c.drift !== 'boolean') throw new StoreInputError('call', 'drift must be a boolean');
  if (
    typeof c.priceRef !== 'string' ||
    c.priceRef.length < 3 ||
    c.priceRef.length > 200 ||
    !PRICE_REF.test(c.priceRef)
  ) {
    throw new StoreInputError('call', 'priceRef must be <commit>:<model>');
  }
  if (c.priced) {
    // inv-61: a priced call has every count, and with any token it is never free.
    if (counts.some((n) => n === null)) throw new StoreInputError('call', 'a priced call has every count');
    const tokens = counts.reduce<number>((a, n) => a + (n ?? 0), 0);
    if (tokens > 0 && c.micros === 0n) throw new StoreInputError('call', 'a priced call with tokens is never $0');
  }
}

/**
 * One transaction. The run row is locked first (`FOR NO KEY UPDATE`: it does not block the
 * run-log inserts that reference the run), so the calls of one run are added one after another;
 * the insert's `ON CONFLICT DO NOTHING` makes a replayed `(stepId, seq)` count once even when the
 * two arrive together (the second waits for the first's commit, then inserts nothing).
 */
export async function addCall(db: Db, c: NewModelCall): Promise<{ added: boolean }> {
  checkCall(c);
  return db.atomic(async (t) => {
    const steps = await t.query<{ run_id: string | null }>('SELECT run_id FROM run_steps WHERE id = $1', [c.stepId]);
    const step = steps[0];
    if (!step) throw new StoreConflictError('not-found', 'step not found');
    // The trigger `model_calls_step_run` is the backstop: a record cannot charge another run.
    if (step.run_id !== c.runId) throw new StoreInputError('call', "runId must be the step's run");
    if (c.runId !== null) {
      const runs = await t.query<{ route: string }>('SELECT route FROM runs WHERE id = $1 FOR NO KEY UPDATE', [
        c.runId,
      ]);
      const run = runs[0];
      if (!run) throw new StoreConflictError('not-found', 'run not found');
      if (run.route === 'seat') throw new StoreConflictError('state', 'a seat run is not metered');
    }
    const usd = microsToUsd(c.micros);
    const inserted = await t.query(
      `INSERT INTO model_calls (run_id, step_id, seq, model, provider, status, input, output, cache_read, cache_write,
         usd, priced, price_ref, drift)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::numeric, $12, $13, $14)
       ON CONFLICT (step_id, seq) DO NOTHING RETURNING seq`,
      [
        c.runId,
        c.stepId,
        c.seq,
        c.model,
        c.provider,
        c.status,
        c.input,
        c.output,
        c.cacheRead,
        c.cacheWrite,
        usd,
        c.priced,
        c.priceRef,
        c.drift,
      ],
    );
    if (inserted.length === 0) return { added: false };
    if (c.runId !== null) {
      await t.query('UPDATE runs SET spend_usd = spend_usd + $2::numeric, calls = calls + 1 WHERE id = $1', [
        c.runId,
        usd,
      ]);
    }
    return { added: true };
  });
}

export async function spendOf(
  db: Db,
  of: { runId: string } | { stepId: string },
): Promise<{ calls: number; micros: bigint }> {
  if (of === null || typeof of !== 'object') throw new StoreInputError('spend', 'spendOf takes a run or a step');
  // A missing run or step throws rather than reading as $0: the meter's `admit` then fails closed.
  if ('runId' in of) {
    if (!isUuid(of.runId)) throw new StoreConflictError('not-found', 'run not found');
    const rows = await db.query<{ calls: number; spend_usd: string }>(
      'SELECT calls, spend_usd FROM runs WHERE id = $1',
      [of.runId],
    );
    const r = rows[0];
    if (!r) throw new StoreConflictError('not-found', 'run not found');
    return { calls: Number(r.calls), micros: usdToMicros(r.spend_usd) };
  }
  if (!isUuid(of.stepId)) throw new StoreConflictError('not-found', 'step not found');
  const rows = await db.query<{ calls: number; usd: string }>(
    `SELECT (SELECT count(*)::int FROM model_calls c WHERE c.step_id = s.id) AS calls,
            (SELECT coalesce(sum(c.usd), 0) FROM model_calls c WHERE c.step_id = s.id) AS usd
       FROM run_steps s WHERE s.id = $1`,
    [of.stepId],
  );
  const r = rows[0];
  if (!r) throw new StoreConflictError('not-found', 'step not found');
  return { calls: Number(r.calls), micros: usdToMicros(r.usd) };
}

/** Count mode only; saturates at the column's maximum rather than fail the step's end. */
export async function addReportedUsd(db: Db, runId: string, micros: bigint): Promise<void> {
  checkMicros('spend', micros, 'micros');
  if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
  await db.atomic(async (t) => {
    const rows = await t.query<{ meter_mode: string | null }>(
      'SELECT meter_mode FROM runs WHERE id = $1 FOR NO KEY UPDATE',
      [runId],
    );
    const run = rows[0];
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    // Evidence from inside the sandbox: only a count-mode run keeps it, and never in `spend_usd`.
    if (run.meter_mode !== 'count') throw new StoreConflictError('state', 'only a count-mode run reports dollars');
    await t.query(
      `UPDATE runs SET reported_usd = least(coalesce(reported_usd, 0) + $2::numeric, $3::numeric) WHERE id = $1`,
      [runId, microsToUsd(micros), microsToUsd(MAX_COLUMN_MICROS)],
    );
  });
}

/**
 * Review fix S3/C4: a step's capped reported dollars, set once and dated; a count-mode run's
 * `reported_usd` grows with it in the same transaction (saturating, as `addReportedUsd`).
 */
export async function setStepReported(db: Db, stepId: string, micros: bigint, at: Date): Promise<{ added: boolean }> {
  checkMicros('spend', micros, 'micros');
  const when = checkDate('spend', at, 'at');
  if (!isUuid(stepId)) throw new StoreConflictError('not-found', 'step not found');
  return db.atomic(async (t) => {
    const rows = await t.query<{ run_id: string | null; reported_usd: string | null }>(
      'SELECT run_id, reported_usd FROM run_steps WHERE id = $1 FOR UPDATE',
      [stepId],
    );
    const step = rows[0];
    if (!step) throw new StoreConflictError('not-found', 'step not found');
    if (step.reported_usd !== null) return { added: false };
    await t.query('UPDATE run_steps SET reported_usd = $2::numeric, reported_at = $3 WHERE id = $1', [
      stepId,
      microsToUsd(micros),
      when,
    ]);
    if (step.run_id !== null) {
      await t.query(
        `UPDATE runs SET reported_usd = least(coalesce(reported_usd, 0) + $2::numeric, $3::numeric)
          WHERE id = $1 AND meter_mode = 'count'`,
        [step.run_id, microsToUsd(micros), microsToUsd(MAX_COLUMN_MICROS)],
      );
    }
    return { added: true };
  });
}

/** Review fix S4: an admitted call, written before it is forwarded; a repeat is a no-op. */
export async function admitCall(
  db: Db,
  a: { stepId: string; seq: number; runId: string | null; mode: MeterMode },
): Promise<void> {
  if (a === null || typeof a !== 'object') throw new StoreInputError('spend', 'an admission must be an object');
  if (typeof a.stepId !== 'string' || !isUuid(a.stepId)) throw new StoreInputError('spend', 'stepId must be a step id');
  if (a.runId !== null && (typeof a.runId !== 'string' || !isUuid(a.runId)))
    throw new StoreInputError('spend', 'runId must be a run id or null');
  if (!Number.isSafeInteger(a.seq) || a.seq < 1 || a.seq > 2_147_483_647)
    throw new StoreInputError('spend', 'seq must be a positive integer');
  if (!(METER_MODES as readonly string[]).includes(a.mode)) throw new StoreInputError('spend', 'unknown meter mode');
  await db.query(
    `INSERT INTO admitted_calls (step_id, seq, run_id, mode) VALUES ($1, $2, $3, $4)
     ON CONFLICT (step_id, seq) DO NOTHING`,
    [a.stepId, a.seq, a.runId, a.mode],
  );
}

/** Review fix S4: admitted calls with no call row, of steps no longer running, oldest first. */
export async function unclosedAdmissions(
  db: Db,
  i: { olderThan: Date; limit: number },
): Promise<{ stepId: string; seq: number; runId: string | null; mode: MeterMode }[]> {
  if (i === null || typeof i !== 'object') throw new StoreInputError('spend', 'unclosedAdmissions takes an object');
  const olderThan = checkDate('spend', i.olderThan, 'olderThan');
  if (!Number.isSafeInteger(i.limit) || i.limit < 1 || i.limit > 10_000)
    throw new StoreInputError('spend', 'limit must be 1 to 10000');
  const rows = await db.query<{ step_id: string; seq: number; run_id: string | null; mode: MeterMode }>(
    `SELECT a.step_id, a.seq, a.run_id, a.mode FROM admitted_calls a
       JOIN run_steps s ON s.id = a.step_id
      WHERE a.at < $1 AND s.state <> 'running'
        AND NOT EXISTS (SELECT 1 FROM model_calls c WHERE c.step_id = a.step_id AND c.seq = a.seq)
      ORDER BY a.at, a.step_id, a.seq
      LIMIT $2`,
    [olderThan, i.limit],
  );
  return rows.map((r) => ({ stepId: r.step_id, seq: Number(r.seq), runId: r.run_id, mode: r.mode }));
}

// ---- the month (3.3) ----

/** `[from, to)` of the UTC calendar month and the UTC day of `at`. */
export function utcPeriods(at: Date): { monthFrom: Date; monthTo: Date; dayFrom: Date; dayTo: Date } {
  const y = at.getUTCFullYear();
  const mo = at.getUTCMonth();
  const d = at.getUTCDate();
  return {
    monthFrom: new Date(Date.UTC(y, mo, 1)),
    monthTo: new Date(Date.UTC(y, mo + 1, 1)),
    dayFrom: new Date(Date.UTC(y, mo, d)),
    dayTo: new Date(Date.UTC(y, mo, d + 1)),
  };
}

/**
 * Dollars from `model_calls.at`, triage included. Count mode's reported dollars (review fix
 * S3/C4/C6) are summed per step by `run_steps.reported_at`, triage included, into the month and
 * into the day (so the day notice can fire in count mode).
 */
export async function monthSpend(db: Db, at: Date): Promise<MonthSpend> {
  const p = utcPeriods(checkDate('spend', at, 'at'));
  const rows = await db.query<{ month: string; day: string; reported: string; day_reported: string }>(
    `SELECT
       (SELECT coalesce(sum(usd), 0) FROM model_calls WHERE at >= $1 AND at < $2) AS month,
       (SELECT coalesce(sum(usd), 0) FROM model_calls WHERE at >= $3 AND at < $4) AS day,
       (SELECT coalesce(sum(reported_usd), 0) FROM run_steps
         WHERE reported_usd IS NOT NULL AND reported_at >= $1 AND reported_at < $2) AS reported,
       (SELECT coalesce(sum(reported_usd), 0) FROM run_steps
         WHERE reported_usd IS NOT NULL AND reported_at >= $3 AND reported_at < $4) AS day_reported`,
    [p.monthFrom, p.monthTo, p.dayFrom, p.dayTo],
  );
  const r = rows[0];
  return {
    micros: usdToMicros(r?.month ?? '0'),
    reportedMicros: usdToMicros(r?.reported ?? '0'),
    dayMicros: usdToMicros(r?.day ?? '0') + usdToMicros(r?.day_reported ?? '0'),
  };
}

// ---- notices (inv-60: once per period and kind) ----

const PERIOD = /^(\d{4})-(\d{2})-(\d{2})$/;

function checkPeriod(period: unknown, kind: BudgetNoticeKind): string {
  const m = typeof period === 'string' ? PERIOD.exec(period) : null;
  if (!m) throw new StoreInputError('notice', 'period must be YYYY-MM-DD');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw new StoreInputError('notice', 'period must be a calendar date');
  }
  if (kind !== 'day' && d !== 1) throw new StoreInputError('notice', 'a month notice is keyed by the first day');
  return period as string;
}

export async function putNotice(db: Db, n: { period: string; kind: BudgetNoticeKind; actor: Actor }): Promise<boolean> {
  if (n === null || typeof n !== 'object') throw new StoreInputError('notice', 'a notice must be an object');
  if (!(BUDGET_NOTICE_KINDS as readonly string[]).includes(n.kind)) throw new StoreInputError('notice', 'unknown kind');
  const period = checkPeriod(n.period, n.kind);
  return db.atomic(async (t) => {
    // The primary key decides: a second caller waits for the first's commit, then inserts nothing.
    const rows = await t.query(
      'INSERT INTO budget_notices (period, kind) VALUES ($1::date, $2) ON CONFLICT (period, kind) DO NOTHING RETURNING kind',
      [period, n.kind],
    );
    if (rows.length === 0) return false;
    await appendLog(t, {
      event: 'budget.notice',
      data: { kind: n.kind },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: n.actor,
    });
    return true;
  });
}

const MONTH = /^(\d{4})-(\d{2})$/;

/** The notices sent in the UTC month `YYYY-MM` (request V7-8 §2), by period then kind. */
export async function noticesOf(db: Db, month: string): Promise<{ period: string; kind: BudgetNoticeKind }[]> {
  const m = typeof month === 'string' ? MONTH.exec(month) : null;
  const mo = m ? Number(m[2]) : 0;
  if (!m || mo < 1 || mo > 12) throw new StoreInputError('notice', 'month must be YYYY-MM');
  const from = `${m[1]}-${m[2]}-01`;
  const rows = await db.query<{ period: string; kind: string }>(
    `SELECT to_char(period, 'YYYY-MM-DD') AS period, kind FROM budget_notices
      WHERE period >= $1::date AND period < ($1::date + interval '1 month')
      ORDER BY period, kind`,
    [from],
  );
  return rows
    .filter((r) => (BUDGET_NOTICE_KINDS as readonly string[]).includes(r.kind))
    .map((r) => ({ period: r.period, kind: r.kind as BudgetNoticeKind }));
}

// ---- the exporter's read of a step's calls (request V7-9 §2) ----

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A step's `model_calls` rows by `seq` (at most `MODEL_CALLS_OF_MAX`); none for a malformed step ID. */
export async function modelCallsOf(db: Db, stepId: string): Promise<ModelCall[]> {
  if (!isUuid(stepId)) return [];
  const rows = await db.query<Record<string, unknown>>(
    `SELECT run_id, step_id, seq, model, provider, status, input, output, cache_read, cache_write,
            usd::text AS usd, priced, price_ref, drift, at
       FROM model_calls WHERE step_id = $1 ORDER BY seq ASC LIMIT $2`,
    [stepId, MODEL_CALLS_OF_MAX],
  );
  return rows.map((r) => ({
    runId: str(r.run_id),
    stepId: String(r.step_id),
    seq: Number(r.seq),
    model: str(r.model),
    provider: str(r.provider),
    status: Number(r.status),
    input: num(r.input),
    output: num(r.output),
    cacheRead: num(r.cache_read),
    cacheWrite: num(r.cache_write),
    micros: usdToMicros(r.usd),
    priced: r.priced === true,
    priceRef: String(r.price_ref ?? ''),
    drift: r.drift === true,
    at: r.at instanceof Date ? r.at : new Date(String(r.at)),
  }));
}

// ---- the budget queue (3.3) ----

export async function setBudgetHold(
  db: Db,
  runId: string,
  h: { held: boolean; startClass: StartClass; actor: Actor },
): Promise<void> {
  if (h === null || typeof h !== 'object' || typeof h.held !== 'boolean') {
    throw new StoreInputError('meter', 'held must be a boolean');
  }
  if (!(START_CLASSES as readonly string[]).includes(h.startClass)) {
    throw new StoreInputError('meter', 'unknown start class');
  }
  if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
  await db.atomic(async (t) => {
    const rows = await t.query<{
      state: string;
      work_item_id: string;
      start_class: string | null;
      budget_queued_at: Date | null;
    }>('SELECT state, work_item_id, start_class, budget_queued_at FROM runs WHERE id = $1 FOR UPDATE', [runId]);
    const run = rows[0];
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    if (run.state !== 'queued') throw new StoreConflictError('state', `run is ${run.state}, not queued`);
    if (!h.held) {
      await t.query('UPDATE runs SET budget_queued_at = NULL WHERE id = $1', [runId]);
      return;
    }
    // The class is the service's, derived once; a different one later is refused (inv-60).
    if (run.start_class !== null && run.start_class !== h.startClass) {
      throw new StoreConflictError('state', "the run's start class is already set");
    }
    // Set once while queued: holding a held run again keeps its first time (the 14 days run from it).
    if (run.budget_queued_at !== null) return;
    // The claim is dropped with the hold: a held run is not claimable until the sweep resumes it.
    // Review fix C1: a run held again after a resume keeps its first hold's time (the run's first
    // `run.budget_queued` row), so a re-hold never restarts the 14-day clock.
    await t.query(
      `UPDATE runs SET budget_queued_at = coalesce(
           (SELECT min(l.at) FROM run_log l WHERE l.run_id = $1 AND l.event = 'run.budget_queued'), now()),
         start_class = $2, claimed_by = NULL, claimed_at = NULL, expires_at = NULL WHERE id = $1`,
      [runId, h.startClass],
    );
    await appendLog(t, {
      event: 'run.budget_queued',
      data: { startClass: h.startClass },
      workItemId: run.work_item_id,
      runId,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: h.actor,
    });
  });
}

export async function budgetQueued(db: Db): Promise<BudgetQueuedRun[]> {
  const rows = await db.query<{
    id: string;
    work_item_id: string;
    start_class: StartClass;
    accepted_at: Date | null;
    budget_queued_at: Date;
  }>(
    `SELECT r.id, r.work_item_id, r.start_class, r.budget_queued_at,
            CASE WHEN b.accepted_by IS NOT NULL THEN b.accepted_at END AS accepted_at
       FROM runs r JOIN briefs b ON b.id = r.brief_id
      WHERE r.budget_queued_at IS NOT NULL AND r.state = 'queued'
      ORDER BY r.budget_queued_at, r.id`,
  );
  return rows.map((r) => ({
    runId: r.id,
    workItemId: r.work_item_id,
    startClass: r.start_class,
    acceptedAt: r.accepted_at === null ? null : new Date(r.accepted_at),
    queuedAt: new Date(r.budget_queued_at),
  }));
}

/** Locks in id order (no deadlock with a second sweep); each run leaves the queue, then is cancelled. */
export async function expireBudgetQueued(db: Db, i: { olderThan: Date; actor: Actor }): Promise<string[]> {
  if (i === null || typeof i !== 'object') throw new StoreInputError('spend', 'expireBudgetQueued takes an object');
  const olderThan = checkDate('spend', i.olderThan, 'olderThan');
  return db.atomic(async (t) => {
    const rows = await t.query<{ id: string; item_state: ItemState }>(
      `SELECT r.id, w.state AS item_state FROM runs r JOIN work_items w ON w.id = r.work_item_id
        WHERE r.state = 'queued' AND r.budget_queued_at IS NOT NULL AND r.budget_queued_at < $1
        ORDER BY r.id FOR UPDATE OF r, w`,
      [olderThan],
    );
    const cancelled: string[] = [];
    for (const row of rows) {
      // An item with a live run is never `failed` (a new run always moves its item to `queued` first), so
      // `failed -> cancelled` (allowed for the owner's `cancel` since #239) is unreachable here.
      const moveItem = canMoveItem(row.item_state, 'cancelled');
      await moveRunIn(t, row.id, {
        from: 'queued',
        to: 'cancelled',
        reason: 'budget',
        actor: i.actor,
        ...(moveItem ? { item: { from: row.item_state, to: 'cancelled' as const } } : {}),
      });
      cancelled.push(row.id);
    }
    return cancelled;
  });
}

// ---- credential leases (identity 7, 9): names and hosts only ----

const SECRET_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function checkLease(l: { runId: string | null; stepId: string; name: string; host: string }): void {
  if (l === null || typeof l !== 'object') throw new StoreInputError('lease', 'a lease must be an object');
  if (l.runId !== null && (typeof l.runId !== 'string' || !isUuid(l.runId))) {
    throw new StoreInputError('lease', 'runId must be a run id or null');
  }
  if (typeof l.stepId !== 'string' || !isUuid(l.stepId)) throw new StoreInputError('lease', 'stepId must be a step id');
  if (typeof l.name !== 'string' || !SECRET_NAME.test(l.name)) {
    throw new StoreInputError('lease', 'name must be an SDS secret name');
  }
  if (
    typeof l.host !== 'string' ||
    l.host.length > 253 ||
    !HOST.test(l.host) ||
    !DeniedHostSchema.safeParse(l.host).success
  ) {
    throw new StoreInputError('lease', 'host must be a lower-case DNS name');
  }
}

type LeaseRow = {
  id: string;
  run_id: string | null;
  step_id: string;
  name: string;
  host: string;
  issued_at: Date;
  ended_at: Date | null;
};

function toLease(r: LeaseRow): CredentialLease {
  return {
    id: r.id,
    runId: r.run_id,
    stepId: r.step_id,
    name: r.name,
    host: r.host,
    issuedAt: new Date(r.issued_at),
    endedAt: r.ended_at === null ? null : new Date(r.ended_at),
  };
}

/** Ends `rows`' open leases (locked by the caller's UPDATE) with one `credential.ended` each. */
async function logEnded(t: Db, workItemId: string, rows: readonly LeaseRow[]): Promise<void> {
  for (const r of rows) {
    await appendLog(t, {
      event: 'credential.ended',
      data: { name: r.name, host: r.host },
      workItemId,
      runId: r.run_id,
      stepId: r.step_id,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
  }
}

const LEASE_COLUMNS = 'id, run_id, step_id, name, host, issued_at, ended_at';

/**
 * Only for a `running` step of that run (or run-less triage step). A renewal replaces the step's
 * open lease of the same name and host: that one ends now, with its `credential.ended`, so at most
 * one lease per secret and host is open and each one's end is in the log.
 */
export async function issueLease(
  db: Db,
  l: { runId: string | null; stepId: string; name: string; host: string },
): Promise<CredentialLease> {
  checkLease(l);
  return db.atomic(async (t) => {
    const steps = await t.query<{ run_id: string | null; work_item_id: string; state: string }>(
      'SELECT run_id, work_item_id, state FROM run_steps WHERE id = $1 FOR SHARE',
      [l.stepId],
    );
    const step = steps[0];
    if (!step) throw new StoreConflictError('not-found', 'step not found');
    if (step.run_id !== l.runId) throw new StoreInputError('lease', "runId must be the step's run");
    if (step.state !== 'running') throw new StoreConflictError('state', `step is ${step.state}`);
    const renewed = await t.query<LeaseRow>(
      `UPDATE credential_leases SET ended_at = greatest(now(), issued_at)
        WHERE step_id = $1 AND name = $2 AND host = $3 AND ended_at IS NULL RETURNING ${LEASE_COLUMNS}`,
      [l.stepId, l.name, l.host],
    );
    await logEnded(t, step.work_item_id, renewed);
    const rows = await t.query<LeaseRow>(
      `INSERT INTO credential_leases (run_id, step_id, name, host) VALUES ($1, $2, $3, $4) RETURNING ${LEASE_COLUMNS}`,
      [l.runId, l.stepId, l.name, l.host],
    );
    const lease = rows[0];
    if (!lease) throw new StoreConflictError('not-found', 'lease not found after insert');
    await appendLog(t, {
      event: 'credential.issued',
      data: { name: l.name, host: l.host },
      workItemId: step.work_item_id,
      runId: l.runId,
      stepId: l.stepId,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
    return toLease(lease);
  });
}

export async function endLeases(db: Db, stepId: string): Promise<number> {
  if (typeof stepId !== 'string' || !isUuid(stepId)) return 0;
  return db.atomic(async (t) => {
    const steps = await t.query<{ work_item_id: string }>('SELECT work_item_id FROM run_steps WHERE id = $1', [stepId]);
    const step = steps[0];
    if (!step) return 0;
    // Row locks make a second caller skip what the first ended: each lease ends, and is logged, once.
    const ended = await t.query<LeaseRow>(
      `UPDATE credential_leases SET ended_at = greatest(now(), issued_at)
        WHERE step_id = $1 AND ended_at IS NULL RETURNING ${LEASE_COLUMNS}`,
      [stepId],
    );
    await logEnded(t, step.work_item_id, ended);
    return ended.length;
  });
}
