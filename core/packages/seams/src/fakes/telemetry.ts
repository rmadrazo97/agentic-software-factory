import type { EventAttrs, GenAttrs, RunAttrs, StepAttrs, Telemetry } from '../types.js';

/** Records every call, so tests can check that only allow-listed attributes are emitted. */
export class RecordingTelemetry implements Telemetry {
  readonly calls: (
    | { kind: 'startRun' | 'endRun'; a: RunAttrs }
    | { kind: 'step'; a: StepAttrs }
    | { kind: 'generation'; a: GenAttrs }
    | { kind: 'event'; a: EventAttrs }
  )[] = [];
  startRun(a: RunAttrs): void {
    this.calls.push({ kind: 'startRun', a });
  }
  step(a: StepAttrs): void {
    this.calls.push({ kind: 'step', a });
  }
  generation(a: GenAttrs): void {
    this.calls.push({ kind: 'generation', a });
  }
  event(a: EventAttrs): void {
    this.calls.push({ kind: 'event', a });
  }
  endRun(a: RunAttrs): void {
    this.calls.push({ kind: 'endRun', a });
  }
}
