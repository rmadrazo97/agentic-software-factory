// The ledger: the service's `Meter` over the store (plan-v0.7 3.2; cost invariants 1 to 3; inv-58,
// inv-59, inv-61). One meter per step (`Budget.meterFor`), bound to the run and step IDs of the
// run's rendered proxy config: the IDs a record carries are never trusted (a sandbox header could
// have put them there), the meter's own are stored. Every record is priced once, with the price
// row in force when it is logged, and stored insert-only; caps read the stored rows (`spendOf`),
// never a trace and never anything the harness reports.
//
// - `admit`: serialized per run (per step for triage), so two calls never both pass the last slot.
//   Count mode: the run's stored calls plus the calls open here reach `2 × maxTurns` → `call-cap`.
//   Usage mode: the run's stored sum reaches `maxBudgetUsd` → `run-cap`. Four calls open →
//   `open-calls` (the proxy answers 429). Never looks at the month. A cap refusal ends the step by
//   the kill path (`ended`, `onEnded`). Missing facts throw: the proxy refuses (fail closed).
//   Decision 59 (record-only, `BUDGET_ENFORCE` false): the caps and `open-calls` never refuse; a
//   run at its cap is a `budget.warning` (once per step and kind) and the call is admitted. Drift
//   still ends the step and refuses every later call (security 6, not a budget rule), and an
//   admission that cannot be written still refuses the call (a call nobody can record never goes).
// - `record`: never throws. A replayed `(stepId, seq)` counts once. A failed store write leaves
//   the call open, so `close` charges it.
// - `close`: every call admitted and never recorded is stored unpriced at the highest `maxCallUsd`
//   (usage mode; record-only with no price table: $0); a write that fails is retried by `Budget.sweep`.
import {
  type Actor,
  type EffectiveConfig,
  type MeterMode,
  MODEL_CALL_MODEL_RE,
  MODEL_CALL_PROVIDER_RE,
  type ModelRefusal,
  type NewModelCall,
  type Prices,
  type StoreQueries,
  storableName,
  toMicros,
} from '@asf/api';
import type { Meter, UsageRecord } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { admit, endsStep } from './admit.js';
import { triageCaps } from './facts.js';
import { recordCallPrice, recordUnrecordedPrice } from './price.js';

/** The store methods the budget uses (the Postgres store, or a test double with the same contract). */
export type BudgetStore = Pick<
  StoreQueries,
  | 'getRun'
  | 'addCall'
  | 'spendOf'
  | 'addReportedUsd'
  | 'setStepReported'
  | 'admitCall'
  | 'unclosedAdmissions'
  | 'monthSpend'
  | 'putNotice'
  | 'setBudgetHold'
  | 'budgetQueued'
  | 'expireBudgetQueued'
  | 'appendLog'
>;

/** A meter could not be given the facts it admits by (fail closed: the proxy refuses the call). */
export class MeterNotReady extends Error {
  override readonly name = 'MeterNotReady';
}

/** A step the meter ended from outside (plan 3.2): a cap refusal or a drift record. */
export interface MeterEnd {
  runId: string | null;
  stepId: string;
  reason: ModelRefusal;
}

/**
 * Decision 59: a cap or month rule that was reached and, with enforcement off, only reported
 * (`budget.warning {kind}`): `run-cap` (usage mode, `maxBudgetUsd`), `call-cap` (count mode),
 * `preflight` (a provider-limit or config rule), `day`, `p80`, `p100` (the month's notices).
 */
export type BudgetWarningKind = 'run-cap' | 'call-cap' | 'preflight' | 'day' | 'p80' | 'p100';

/** What the meter admits by, read once per step: a run's facts were fixed at its start (inv-67). */
interface MeterFacts {
  mode: MeterMode;
  /** Null: no dollar cap is set (record-only only; enforcement throws `MeterNotReady`). */
  maxBudgetUsd: number | null;
  /** Null: no call cap is set (record-only only). */
  callCap: number | null;
  workItemId: string | null;
}

/** The ledger's shared parts, owned by the budget (`createBudget`). */
export interface LedgerCore {
  store: BudgetStore;
  log: ServiceLogger;
  /** `BUDGET_ENFORCE` unless a test of the kept path says otherwise (decision 59). */
  enforce: boolean;
  /** The applied config now (the price row in force is the one in its commit, plan §5). */
  config(): EffectiveConfig | null;
  /** The meter mode a run-less (triage) step gets now (`meterModeOf`). */
  triageMode(): MeterMode;
  /** Serializes `fn` with every other admit of the same key (a run, or a triage step). */
  serial<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** A call stored (`added`): the month's in-memory sum grows. */
  added(micros: bigint): void;
  /** A step ended from outside: the kill path (V7-6) listens here. */
  ended(e: MeterEnd): void;
  /** A close-time write that failed; `sweep` retries it. */
  pending(c: NewModelCall): void;
  /** The step's meter closed: the budget forgets it. */
  closed(m: LedgerMeter): void;
}

const ACTOR: Actor = 'service';

/** Prices and the commit to price with: the applied map's, else the ones the meter saw at creation. */
interface PriceTable {
  prices: Prices;
  commit: string;
}

export class LedgerMeter implements Meter {
  /** Steps this meter ended (at most one entry: its own step), as `FakeMeter.ended`. */
  readonly endedWith: MeterEnd[] = [];
  private facts: MeterFacts | null = null;
  private nextSeq = 1;
  private readonly admitted = new Set<number>();
  private readonly open = new Set<number>();
  private readonly stored = new Set<number>();
  private readonly logged = new Set<ModelRefusal>();
  private readonly warned = new Set<BudgetWarningKind>();
  private closed = false;

  constructor(
    private readonly core: LedgerCore,
    readonly runId: string | null,
    readonly stepId: string,
    private readonly table: PriceTable | null,
  ) {}

  async admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }> {
    // The proxy names the step from its rendered config; any other step is not this meter's.
    if (stepId !== this.stepId) throw new MeterNotReady('admit for another step');
    return this.core.serial(this.runId ?? `step:${this.stepId}`, async () => {
      if (this.closed) throw new MeterNotReady('the step has ended');
      const ended = this.endedWith[0];
      if (ended) return this.refuse(ended.reason);
      const f = await this.loadFacts();
      const spent = await this.core.store.spendOf(this.runId ? { runId: this.runId } : { stepId: this.stepId });
      const d = admit({
        mode: f.mode,
        spentMicros: spent.micros,
        // No cap set (record-only): nothing to reach.
        maxBudgetUsd: f.maxBudgetUsd ?? Number.MAX_SAFE_INTEGER / 1e6,
        calls: spent.calls + this.open.size,
        callCap: f.callCap ?? Number.MAX_SAFE_INTEGER,
        openCalls: this.open.size,
      });
      if (!d.ok && this.core.enforce) return this.refuse(d.reason);
      // Decision 59: a cap reached is reported, never refused (`open-calls` only bounded the overshoot past a cap).
      if (!d.ok && d.reason !== 'open-calls') this.warnCap(d.reason, f);
      const seq = this.nextSeq++;
      // Review fix S4: the admission is written before the call goes out, so a call this process
      // never records or closes (a crash) is still charged by the sweep. A failed write admits
      // nothing (the proxy refuses the call: fail closed).
      try {
        await this.core.store.admitCall({ stepId: this.stepId, seq, runId: this.runId, mode: f.mode });
      } catch (e) {
        this.core.log.error('budget.admission_unwritten', { stepId: this.stepId, error: errorName(e) });
        throw new MeterNotReady('the admission could not be written');
      }
      this.admitted.add(seq);
      this.open.add(seq);
      return { ok: true, seq };
    });
  }

  async record(r: UsageRecord): Promise<void> {
    try {
      if (r.runId !== this.runId || r.stepId !== this.stepId) {
        // Stored under the meter's own IDs (inv-58): a record never moves spend to another run.
        this.core.log.warn('budget.record_ids_ignored', { stepId: this.stepId });
      }
      const seq = r.seq;
      if (!Number.isSafeInteger(seq) || seq < 1) {
        this.core.log.warn('budget.record_bad_seq', { stepId: this.stepId });
        return; // the admitted call stays open, so `close` charges it
      }
      if (this.stored.has(seq)) return; // a replayed record counts once
      if (!this.admitted.has(seq)) {
        // Not admitted here: still a call that happened, so it is charged; later seqs skip past it.
        this.core.log.warn('budget.record_unadmitted', { stepId: this.stepId, seq });
        this.nextSeq = Math.max(this.nextSeq, seq + 1);
      }
      const f = await this.loadFacts();
      const table = this.priceTable(f.mode);
      const price = recordCallPrice(r, table.prices, f.mode, table.commit, this.core.enforce);
      await this.write({
        runId: this.runId,
        stepId: this.stepId,
        seq,
        // Review fix S9: a name the store would refuse is kept as null, so the write never fails on it.
        model: storableName(r.model, MODEL_CALL_MODEL_RE),
        provider: storableName(r.provider, MODEL_CALL_PROVIDER_RE),
        status: r.status,
        input: r.input,
        output: r.output,
        cacheRead: r.cacheRead,
        cacheWrite: r.cacheWrite,
        micros: price.micros,
        priced: price.priced,
        priceRef: price.priceRef,
        drift: r.drift === true,
      });
      if (r.drift === true) await this.end('drift');
    } catch (e) {
      this.core.log.error('budget.record_failed', { stepId: this.stepId, error: errorName(e) });
    }
  }

  async close(stepId: string): Promise<void> {
    if (stepId !== this.stepId) return;
    try {
      await this.closeCalls();
      await this.warnAtClose();
    } finally {
      this.core.closed(this);
    }
  }

  /**
   * Decision 59: the last calls of a step can pass the run's cap with no later admit to see it; the
   * close reads the stored sum once and reports it (record-only; enforcement refused at admit).
   */
  private async warnAtClose(): Promise<void> {
    if (this.core.enforce || !this.facts || this.admitted.size === 0) return;
    const f = this.facts;
    try {
      const spent = await this.core.store.spendOf(this.runId ? { runId: this.runId } : { stepId: this.stepId });
      if (f.mode === 'usage' && f.maxBudgetUsd !== null && spent.micros >= toMicros(f.maxBudgetUsd))
        this.warnCap('run-cap', f);
      if (f.mode === 'count' && f.callCap !== null && spent.calls >= f.callCap) this.warnCap('call-cap', f);
    } catch (e) {
      this.core.log.error('budget.warning_check_failed', { stepId: this.stepId, error: errorName(e) });
    }
  }

  /** `budget.warning {kind}` once per step and kind: the cap is reported, the call goes on (decision 59). */
  private warnCap(kind: 'run-cap' | 'call-cap', f: MeterFacts): void {
    if (this.warned.has(kind)) return;
    this.warned.add(kind);
    this.core.log.warn('budget.warning', {
      kind,
      runId: this.runId,
      stepId: this.stepId,
      cap: kind === 'run-cap' ? f.maxBudgetUsd : f.callCap,
      enforced: false,
    });
  }

  private closeCalls(): Promise<void> {
    return this.core.serial(this.runId ?? `step:${this.stepId}`, async () => {
      this.closed = true;
      const unrecorded = [...this.admitted].filter((s) => !this.stored.has(s));
      if (unrecorded.length === 0) return;
      let mode: MeterMode;
      let table: PriceTable;
      try {
        mode = (await this.loadFacts()).mode;
        table = this.priceTable(mode);
      } catch (e) {
        // Without facts or prices nothing can be priced; the calls are logged and left to no one:
        // a meter with no facts admitted nothing, so this is unreachable in practice.
        this.core.log.error('budget.close_unpriced', {
          stepId: this.stepId,
          calls: unrecorded.length,
          error: errorName(e),
        });
        return;
      }
      for (const seq of unrecorded) {
        const price = recordUnrecordedPrice(table.prices, mode, table.commit, this.core.enforce);
        const call: NewModelCall = {
          runId: this.runId,
          stepId: this.stepId,
          seq,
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
        try {
          await this.write(call);
        } catch (e) {
          this.stored.add(seq); // owned by the sweep's retry from here on
          this.open.delete(seq);
          this.core.pending(call);
          this.core.log.error('budget.close_write_failed', { stepId: this.stepId, seq, error: errorName(e) });
        }
      }
    });
  }

  /** Calls admitted and not yet recorded or closed (tests). */
  openCalls(): number {
    return this.open.size;
  }

  private async write(call: NewModelCall): Promise<void> {
    const { added } = await this.core.store.addCall(call);
    this.stored.add(call.seq);
    this.open.delete(call.seq);
    if (added) this.core.added(call.micros);
  }

  private async refuse(reason: ModelRefusal): Promise<{ ok: false; reason: ModelRefusal }> {
    if (endsStep(reason)) await this.end(reason);
    else await this.logRefusal(reason);
    return { ok: false, reason };
  }

  private async end(reason: ModelRefusal): Promise<void> {
    if (this.endedWith.length > 0) return;
    const e: MeterEnd = { runId: this.runId, stepId: this.stepId, reason };
    this.endedWith.push(e);
    await this.logRefusal(reason);
    this.core.ended(e);
  }

  /** `model.refused {reason}`, once per step and reason (a looping harness would flood the log). */
  private async logRefusal(reason: ModelRefusal): Promise<void> {
    if (this.logged.has(reason)) return;
    this.logged.add(reason);
    this.core.log.warn('budget.model_refused', { stepId: this.stepId, reason });
    try {
      await this.core.store.appendLog({
        event: 'model.refused',
        data: { reason },
        workItemId: this.facts?.workItemId ?? null,
        runId: this.runId,
        stepId: this.stepId,
        decision: 'refused',
        reason: null,
        actor: ACTOR,
      });
    } catch (e) {
      this.core.log.error('budget.refusal_log_failed', { stepId: this.stepId, error: errorName(e) });
    }
  }

  private priceTable(mode: MeterMode): PriceTable {
    if (mode === 'count') return { prices: {}, commit: this.core.config()?.commit ?? this.table?.commit ?? '-' };
    const cfg = this.core.config();
    const prices = cfg?.models.prices;
    if (cfg && prices && Object.keys(prices).length > 0) return { prices, commit: cfg.commit };
    if (this.table && Object.keys(this.table.prices).length > 0) return this.table;
    // Decision 59: with no price row the call is still recorded (tokens, status), at $0.
    if (!this.core.enforce) return { prices: {}, commit: cfg?.commit ?? this.table?.commit ?? '-' };
    throw new MeterNotReady('no price table');
  }

  private async loadFacts(): Promise<MeterFacts> {
    if (this.facts) return this.facts;
    let facts: MeterFacts;
    if (this.runId === null) {
      const cfg = this.core.config();
      if (!cfg) throw new MeterNotReady('no applied config');
      const mode = this.core.triageMode();
      const caps = triageCaps(cfg);
      if (this.core.enforce && mode === 'usage' && caps.maxBudgetUsd === null)
        throw new MeterNotReady('no maxBudgetUsd');
      facts = { mode, maxBudgetUsd: caps.maxBudgetUsd, callCap: caps.callCap, workItemId: null };
    } else {
      const run = await this.core.store.getRun(this.runId);
      if (!run) throw new MeterNotReady('unknown run');
      const mode = run.meterMode ?? null;
      if (mode === null) throw new MeterNotReady('the run has no meter facts');
      const maxBudgetUsd = run.budgetUsd ?? null;
      const cap = run.callCap ?? null;
      if (this.core.enforce) {
        if (mode === 'usage' && maxBudgetUsd === null) throw new MeterNotReady('no budgetUsd');
        if (mode === 'count' && cap === null) throw new MeterNotReady('no callCap');
      }
      facts = { mode, maxBudgetUsd, callCap: cap, workItemId: run.workItemId };
    }
    // With enforcement, usage mode admits nothing it cannot price; record-only records it at $0.
    if (facts.mode === 'usage' && this.core.enforce) this.priceTable('usage');
    this.facts = facts;
    return facts;
  }
}

/** The error's class name only: a message could carry text (invariant 15). */
export function errorName(e: unknown): string {
  return e instanceof Error ? e.name : 'unknown';
}
