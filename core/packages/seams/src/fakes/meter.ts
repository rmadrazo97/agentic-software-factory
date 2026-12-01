// The reference `Meter` (plan-v0.7 §5 fakes; from route-anthropic's testing/fake-meter.ts, V7-0):
// in memory, with the price rules of `@asf/api` the service's budget module uses. Calls are keyed by
// (stepId, seq); a record seen twice counts once; every call is priced once, when recorded, and
// never recomputed; `close` prices calls admitted and never recorded at the highest `maxCallUsd`.
// `admit` refuses at the step's dollar cap (usage mode) or call cap (count mode), and at
// `MAX_OPEN_CALLS` open; a cap refusal or a drift record ends the step (`ended`), as the service's
// kill path would. With `down`, `admit` throws: the proxy must refuse the call (fail closed).
import {
  type CallPrice,
  MAX_OPEN_CALLS,
  type MeterMode,
  type ModelRefusal,
  type Prices,
  priceCall,
  toMicros,
  unrecordedCallPrice,
} from '@asf/api';
import type { Meter, UsageRecord } from '../types.js';

export interface FakeMeterStep {
  /** Null: triage (no run row). */
  runId: string | null;
  /** `limits.maxBudgetUsd` (usage mode). */
  maxBudgetUsd: number;
  /** `2 × maxTurns` (count mode). */
  callCap: number;
}

export interface FakeMeterOptions {
  mode: MeterMode;
  prices: Prices;
  /** The applied model-map commit (`price_ref`). */
  commit: string;
  steps: Record<string, FakeMeterStep>;
}

export interface FakeMeterCall {
  /** Null for a call admitted and never recorded (priced at `close`). */
  record: UsageRecord | null;
  price: CallPrice;
}

export class FakeMeter implements Meter {
  readonly calls = new Map<string, FakeMeterCall>();
  readonly refusals: { stepId: string; reason: ModelRefusal }[] = [];
  /** Steps the meter ended (a cap refusal or a drift record), with why, in order. */
  readonly ended: { stepId: string; reason: ModelRefusal }[] = [];
  /** When true, `admit` throws: the proxy must refuse every call. */
  down = false;
  private readonly admitted = new Map<string, number[]>();
  private readonly open = new Map<string, Set<number>>();

  constructor(private readonly o: FakeMeterOptions) {}

  async admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }> {
    if (this.down) throw new Error('meter unavailable');
    const step = this.o.steps[stepId];
    if (!step) throw new Error('unknown step');
    const seqs = this.admitted.get(stepId) ?? [];
    const open = this.open.get(stepId) ?? new Set<number>();
    let reason: ModelRefusal | null = null;
    if (this.o.mode === 'usage') {
      if (this.spentMicros(stepId) >= toMicros(step.maxBudgetUsd)) reason = 'run-cap';
    } else if (seqs.length >= step.callCap) {
      reason = 'call-cap';
    }
    if (reason === null && open.size >= MAX_OPEN_CALLS) reason = 'open-calls';
    if (reason !== null) {
      this.refusals.push({ stepId, reason });
      if (reason !== 'open-calls') this.end(stepId, reason);
      return { ok: false, reason };
    }
    const seq = seqs.length + 1;
    seqs.push(seq);
    open.add(seq);
    this.admitted.set(stepId, seqs);
    this.open.set(stepId, open);
    return { ok: true, seq };
  }

  async record(r: UsageRecord): Promise<void> {
    const key = `${r.stepId}#${r.seq}`;
    this.open.get(r.stepId)?.delete(r.seq);
    if (this.calls.has(key)) return; // a replayed record counts once
    this.calls.set(key, { record: r, price: priceCall(r, this.o.prices, this.o.mode, this.o.commit) });
    if (r.drift) this.end(r.stepId, 'drift');
  }

  async close(stepId: string): Promise<void> {
    for (const seq of this.admitted.get(stepId) ?? []) {
      const key = `${stepId}#${seq}`;
      if (this.calls.has(key)) continue;
      this.calls.set(key, { record: null, price: unrecordedCallPrice(this.o.prices, this.o.mode, this.o.commit) });
    }
    this.open.delete(stepId);
  }

  /** The step's stored sum, micro-dollars: what the run row holds (inv-58: the rows sum to it). */
  spentMicros(stepId: string): bigint {
    let s = 0n;
    for (const c of this.callsOf(stepId)) s += c.price.micros;
    return s;
  }

  callsOf(stepId: string): FakeMeterCall[] {
    return [...this.calls].filter(([k]) => k.startsWith(`${stepId}#`)).map(([, c]) => c);
  }

  private end(stepId: string, reason: ModelRefusal): void {
    if (!this.ended.some((e) => e.stepId === stepId)) this.ended.push({ stepId, reason });
  }
}
