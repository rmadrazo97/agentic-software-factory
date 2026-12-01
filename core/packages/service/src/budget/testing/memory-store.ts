// An in-memory stand-in for the store methods the budget uses (`BudgetStore`), with the contract
// semantics of `@asf/api`'s `Store` (v0.7 §5, §6): `model_calls` insert-only and keyed by
// (step, seq), `addCall` adding to the run row in the same step, `budget_notices` one per period
// and kind, the budget queue on `queued` runs only. Tests only: the Postgres store's tests (V7-1)
// cover the SQL.
import {
  type BudgetNoticeKind,
  type BudgetQueuedRun,
  type LogEntryInput,
  type MeterMode,
  type ModelCall,
  type MonthSpend,
  type NewModelCall,
  type Run,
  type RunMeter,
  type StartClass,
  StoreConflictError,
} from '@asf/api';
import type { BudgetStore } from '../ledger.js';
import { dayPeriod, monthPeriod } from '../month.js';

export interface MemRun {
  id: string;
  workItemId: string;
  state: 'queued' | 'running' | 'cancelled' | 'failed';
  reason: string | null;
  meter: RunMeter | null;
  spendMicros: bigint;
  calls: number;
  reported: { micros: bigint; at: Date }[];
  budgetQueuedAt: Date | null;
  startClass: StartClass | null;
  acceptedAt: Date | null;
}

export class MemoryBudgetStore implements BudgetStore {
  readonly runs = new Map<string, MemRun>();
  readonly calls: ModelCall[] = [];
  readonly notices = new Map<string, Date>();
  readonly log: LogEntryInput[] = [];
  /** Makes the next N `addCall`s throw (a lost database). */
  failAddCalls = 0;
  /** Calls to `monthSpend` (tests check reloads). */
  monthReads = 0;
  /** Review fix S3/C4: steps' reported dollars, set once (`run_steps.reported_usd`). */
  readonly stepReported = new Map<string, { micros: bigint; at: Date }>();
  /** Review fix S4: admissions (`admitted_calls`) and the steps still running. */
  readonly admissions: { stepId: string; seq: number; runId: string | null; mode: MeterMode; at: Date }[] = [];
  readonly runningSteps = new Set<string>();
  /** Makes the next N `admitCall`s throw. */
  failAdmits = 0;

  constructor(private readonly now: () => Date) {}

  addRun(id: string, meter: RunMeter | null, o: Partial<MemRun> = {}): MemRun {
    const r: MemRun = {
      id,
      workItemId: `item-${id}`,
      state: 'running',
      reason: null,
      meter,
      spendMicros: 0n,
      calls: 0,
      reported: [],
      budgetQueuedAt: null,
      startClass: meter?.startClass ?? null,
      acceptedAt: null,
      ...o,
    };
    this.runs.set(id, r);
    return r;
  }

  async getRun(id: string): Promise<Run | null> {
    const r = this.runs.get(id);
    if (!r) return null;
    return {
      id: r.id,
      workItemId: r.workItemId,
      meterMode: r.meter?.meterMode ?? null,
      startClass: r.meter?.startClass ?? null,
      budgetUsd: r.meter?.budgetUsd ?? null,
      callCap: r.meter?.callCap ?? null,
    } as Run;
  }

  async addCall(c: NewModelCall): Promise<{ added: boolean }> {
    if (this.failAddCalls > 0) {
      this.failAddCalls--;
      throw new Error('database unavailable');
    }
    if (c.micros < 0n || [c.input, c.output, c.cacheRead, c.cacheWrite].some((n) => n !== null && n < 0)) {
      throw new Error('negative');
    }
    if (c.priced && c.micros === 0n && [c.input, c.output, c.cacheRead, c.cacheWrite].some((n) => (n ?? 0) > 0)) {
      throw new Error('a priced call with tokens is never $0'); // the migration's CHECK (inv-61)
    }
    if (this.calls.some((x) => x.stepId === c.stepId && x.seq === c.seq)) return { added: false };
    this.calls.push({ ...c, at: this.now() });
    if (c.runId !== null) {
      const r = this.runs.get(c.runId);
      if (!r) throw new Error('unknown run');
      r.spendMicros += c.micros;
      r.calls += 1;
    }
    return { added: true };
  }

  async spendOf(of: { runId: string } | { stepId: string }): Promise<{ calls: number; micros: bigint }> {
    if ('runId' in of) {
      const r = this.runs.get(of.runId);
      return { calls: r?.calls ?? 0, micros: r?.spendMicros ?? 0n };
    }
    const mine = this.calls.filter((c) => c.stepId === of.stepId);
    return { calls: mine.length, micros: mine.reduce((s, c) => s + c.micros, 0n) };
  }

  async addReportedUsd(runId: string, micros: bigint): Promise<void> {
    const r = this.runs.get(runId);
    if (!r) throw new Error('unknown run');
    if (micros < 0n) throw new Error('negative');
    r.reported.push({ micros, at: this.now() });
  }

  async setStepReported(stepId: string, micros: bigint, at: Date): Promise<{ added: boolean }> {
    if (micros < 0n) throw new Error('negative');
    if (this.stepReported.has(stepId)) return { added: false };
    this.stepReported.set(stepId, { micros, at });
    const runId = this.calls.find((c) => c.stepId === stepId)?.runId ?? null;
    const r = runId ? this.runs.get(runId) : undefined;
    if (r && r.meter?.meterMode === 'count') r.reported.push({ micros, at });
    return { added: true };
  }

  async admitCall(a: { stepId: string; seq: number; runId: string | null; mode: MeterMode }): Promise<void> {
    if (this.failAdmits > 0) {
      this.failAdmits--;
      throw new Error('database unavailable');
    }
    if (this.admissions.some((x) => x.stepId === a.stepId && x.seq === a.seq)) return;
    this.admissions.push({ ...a, at: this.now() });
  }

  async unclosedAdmissions(i: {
    olderThan: Date;
    limit: number;
  }): Promise<{ stepId: string; seq: number; runId: string | null; mode: MeterMode }[]> {
    return this.admissions
      .filter(
        (a) =>
          a.at < i.olderThan &&
          !this.runningSteps.has(a.stepId) &&
          !this.calls.some((c) => c.stepId === a.stepId && c.seq === a.seq),
      )
      .slice(0, i.limit)
      .map(({ stepId, seq, runId, mode }) => ({ stepId, seq, runId, mode }));
  }

  async monthSpend(at: Date): Promise<MonthSpend> {
    this.monthReads++;
    const month = monthPeriod(at);
    const day = dayPeriod(at);
    let micros = 0n;
    let dayMicros = 0n;
    let reportedMicros = 0n;
    for (const c of this.calls) {
      if (monthPeriod(c.at) === month) micros += c.micros;
      if (dayPeriod(c.at) === day) dayMicros += c.micros;
    }
    // As the store (review fix S3/C4/C6): reported dollars per step, by date, in the month and the day.
    for (const x of this.stepReported.values()) {
      if (monthPeriod(x.at) === month) reportedMicros += x.micros;
      if (dayPeriod(x.at) === day) dayMicros += x.micros;
    }
    return { micros, reportedMicros, dayMicros };
  }

  async putNotice(n: { period: string; kind: BudgetNoticeKind }): Promise<boolean> {
    const key = `${n.period}|${n.kind}`;
    if (this.notices.has(key)) return false;
    this.notices.set(key, this.now());
    this.log.push({
      event: 'budget.notice',
      data: { kind: n.kind },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
    return true;
  }

  async setBudgetHold(runId: string, h: { held: boolean; startClass: StartClass }): Promise<void> {
    const r = this.runs.get(runId);
    if (r?.state !== 'queued') throw new StoreConflictError('state', 'not queued');
    if (h.held) {
      r.budgetQueuedAt ??= this.now();
      r.startClass = h.startClass;
    } else {
      r.budgetQueuedAt = null;
    }
  }

  async budgetQueued(): Promise<BudgetQueuedRun[]> {
    return [...this.runs.values()]
      .filter((r) => r.budgetQueuedAt !== null)
      .map((r) => ({
        runId: r.id,
        workItemId: r.workItemId,
        startClass: r.startClass ?? 'background',
        acceptedAt: r.acceptedAt,
        queuedAt: r.budgetQueuedAt as Date,
      }));
  }

  async expireBudgetQueued(i: { olderThan: Date }): Promise<string[]> {
    const gone: string[] = [];
    for (const r of this.runs.values()) {
      if (r.budgetQueuedAt !== null && r.budgetQueuedAt < i.olderThan) {
        r.budgetQueuedAt = null;
        r.state = 'cancelled';
        r.reason = 'budget';
        gone.push(r.id);
      }
    }
    return gone;
  }

  async appendLog(entry: LogEntryInput): Promise<number> {
    this.log.push(entry);
    return this.log.length;
  }

  /** The stored rows of a run, summed: inv-58's "the rows sum to the run row". */
  rowsOf(runId: string): bigint {
    return this.calls.filter((c) => c.runId === runId).reduce((s, c) => s + c.micros, 0n);
  }
}
