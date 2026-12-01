// The proxy's side of the meter (plan-v0.7 3.2): `admit` at call start, failing closed, and
// `record` at call end, never throwing. The meter is the service's (`Budget.meterFor`), reached
// where no sandbox can reach it (v0.6 inv-48); the proxy trusts nothing it answers beyond the
// shapes below. A throw, a timeout or an answer of another shape refuses the call
// (`meter-unavailable`); only a known refusal reason passes through (`open-calls` is answered 429,
// the others 403). Decision 59: the service's meter is record-only and answers no cap refusal; the
// pass-through stays for a meter that does (the kept enforcing path, and the seams contract).
import { type Meter, MODEL_REFUSALS, type ModelRefusal, type UsageRecord } from '@asf/seams';

/** How long the proxy waits on the meter before it refuses the call (fail closed). */
export const ADMIT_TIMEOUT_MS = 10_000;
/** How long a record may take before the proxy stops waiting (the meter's `close` then prices the call). */
export const RECORD_TIMEOUT_MS = 10_000;

export type Admission = { ok: true; seq: number } | { ok: false; reason: ModelRefusal | 'meter-unavailable' };

export interface MeterClient {
  admit(stepId: string): Promise<Admission>;
  /** Never throws or rejects. */
  record(r: UsageRecord): Promise<void>;
}

const TIMEOUT = Symbol('timeout');

function within<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  let t: NodeJS.Timeout | undefined;
  const timer = new Promise<typeof TIMEOUT>((resolve) => {
    t = setTimeout(() => resolve(TIMEOUT), ms);
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

/** The proxy's guarded view of a step's meter. */
export function meterClient(meter: Meter, o: { admitTimeoutMs?: number; recordTimeoutMs?: number } = {}): MeterClient {
  return {
    async admit(stepId) {
      let a: unknown;
      try {
        a = await within(
          Promise.resolve().then(() => meter.admit(stepId)),
          o.admitTimeoutMs ?? ADMIT_TIMEOUT_MS,
        );
      } catch {
        return { ok: false, reason: 'meter-unavailable' };
      }
      if (typeof a !== 'object' || a === null) return { ok: false, reason: 'meter-unavailable' };
      const x = a as { ok?: unknown; seq?: unknown; reason?: unknown };
      if (x.ok === true && typeof x.seq === 'number' && Number.isSafeInteger(x.seq) && x.seq > 0)
        return { ok: true, seq: x.seq };
      if (x.ok === false && typeof x.reason === 'string' && (MODEL_REFUSALS as readonly string[]).includes(x.reason))
        return { ok: false, reason: x.reason as ModelRefusal };
      return { ok: false, reason: 'meter-unavailable' };
    },
    async record(r) {
      try {
        await within(
          Promise.resolve().then(() => meter.record(r)),
          o.recordTimeoutMs ?? RECORD_TIMEOUT_MS,
        );
      } catch {
        // `record` never throws (plan §5); a lost record is priced by `Meter.close` at step end.
      }
    },
  };
}
