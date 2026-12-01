import { ExportFailed, type ExportFailureStatus } from '../errors.js';
import type { EventAttrs, FlushResult, GenAttrs, RunAttrs, StepAttrs, Telemetry } from '../types.js';

/**
 * Records every call, so tests can check that only allow-listed attributes are emitted. v0.4:
 * `flush` counts its calls and, between flushes, how many calls it would have sent; `failNextFlush`
 * makes the next one reject with `ExportFailed(status)`, `throwOnCall` makes the five calls throw
 * (inv-32: a throwing seam must not touch a run), and `rejectNext` makes the next flush report
 * rejected spans (a partial success).
 */
export class RecordingTelemetry implements Telemetry {
  readonly calls: (
    | { kind: 'startRun' | 'endRun'; a: RunAttrs }
    | { kind: 'step'; a: StepAttrs }
    | { kind: 'generation'; a: GenAttrs }
    | { kind: 'event'; a: EventAttrs }
  )[] = [];
  /** `flush` calls so far, failed ones included. */
  flushes = 0;
  /** What each successful flush reported, in order. */
  readonly flushed: FlushResult[] = [];
  #pending = 0;
  #failures: ExportFailureStatus[] = [];
  #rejected = 0;
  #throw = false;

  /** The next `flush` rejects with `ExportFailed(status)` (queued: later calls queue more). */
  failNextFlush(status: ExportFailureStatus): void {
    this.#failures.push(status);
  }
  /** The next successful `flush` reports `n` of its spans rejected. */
  rejectNext(n: number): void {
    this.#rejected = n;
  }
  /** Makes the five calls throw (a broken adapter), to test that a caller survives it. */
  throwOnCall(on = true): void {
    this.#throw = on;
  }

  #record(c: RecordingTelemetry['calls'][number]): void {
    if (this.#throw) throw new Error('telemetry adapter failure');
    this.calls.push(c);
    this.#pending += 1;
  }
  startRun(a: RunAttrs): void {
    this.#record({ kind: 'startRun', a });
  }
  step(a: StepAttrs): void {
    this.#record({ kind: 'step', a });
  }
  generation(a: GenAttrs): void {
    this.#record({ kind: 'generation', a });
  }
  event(a: EventAttrs): void {
    this.#record({ kind: 'event', a });
  }
  endRun(a: RunAttrs): void {
    this.#record({ kind: 'endRun', a });
  }
  async flush(): Promise<FlushResult> {
    this.flushes += 1;
    const pending = this.#pending;
    this.#pending = 0;
    const status = this.#failures.shift();
    if (status !== undefined) throw new ExportFailed(status);
    const rejected = Math.min(this.#rejected, pending);
    this.#rejected = 0;
    const r = { sent: pending - rejected, rejected };
    this.flushed.push(r);
    return r;
  }
}
