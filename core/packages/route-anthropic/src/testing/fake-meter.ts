// An in-memory `Meter` built from this package's pure functions: the shape seams' `FakeMeter` (plan
// §5) and the service's `budget/ledger` (V7-5) take. Calls are keyed by (stepId, seq); a record seen
// twice counts once; every call is priced once, when recorded, and never recomputed; `close` prices
// calls admitted and never recorded at the highest `maxCallUsd`.
import { admit } from '../caps.js';
import { type CallPrice, highestRow, type PriceTable, priceCall, toMicros } from '../price.js';
import type { Meter, MeterMode, ModelRefusal, UsageRecord } from '../proposed-contract.js';

export interface StoredCall {
  record: UsageRecord | null;
  price: CallPrice;
}

export interface FakeMeterOptions {
  mode: MeterMode;
  table: PriceTable;
  commit: string;
  /** Per step: the run it belongs to (null: triage), its dollar cap and its call cap. */
  steps: Record<string, { runId: string | null; maxBudgetUsd: number; callCap: number }>;
}

export class FakeMeter implements Meter {
  readonly calls = new Map<string, StoredCall>();
  readonly refusals: Array<{ stepId: string; reason: ModelRefusal }> = [];
  private readonly admitted = new Map<string, number[]>();
  private readonly open = new Map<string, Set<number>>();
  /** When true, `admit` throws: the proxy must fail closed. */
  down = false;

  constructor(private readonly o: FakeMeterOptions) {}

  async admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }> {
    if (this.down) throw new Error('meter unavailable');
    const step = this.o.steps[stepId];
    if (!step) throw new Error('unknown step');
    const seqs = this.admitted.get(stepId) ?? [];
    const open = this.open.get(stepId) ?? new Set<number>();
    const d = admit({
      mode: this.o.mode,
      spentMicros: this.spentMicros(stepId),
      maxBudgetUsd: step.maxBudgetUsd,
      calls: seqs.length,
      callCap: step.callCap,
      openCalls: open.size,
    });
    if (!d.ok) {
      this.refusals.push({ stepId, reason: d.reason });
      return d;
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
    this.calls.set(key, { record: r, price: priceCall(r, this.o.table, this.o.mode, this.o.commit) });
  }

  async close(stepId: string): Promise<void> {
    for (const seq of this.admitted.get(stepId) ?? []) {
      const key = `${stepId}#${seq}`;
      if (this.calls.has(key)) continue;
      const micros = this.o.mode === 'usage' ? toMicros(highestRow(this.o.table).maxCallUsd) : 0n;
      this.calls.set(key, {
        record: null,
        price: { micros, priced: false, row: micros ? 'max-call' : 'none', priceRef: `${this.o.commit}:-` },
      });
    }
    this.open.delete(stepId);
  }

  /** The step's stored sum: what the run row holds (inv-58's property: rows sum to the run row). */
  spentMicros(stepId: string): bigint {
    let s = 0n;
    for (const [k, c] of this.calls) if (k.startsWith(`${stepId}#`)) s += c.price.micros;
    return s;
  }

  callsOf(stepId: string): StoredCall[] {
    return [...this.calls].filter(([k]) => k.startsWith(`${stepId}#`)).map(([, c]) => c);
  }
}
