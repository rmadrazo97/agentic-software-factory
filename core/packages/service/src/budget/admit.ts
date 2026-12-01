// The meter's answer at call start (plan-v0.7 3.2 step 1; cost invariant 2; inv-59), pure. The
// meter (V7-5) calls it with the sums it read from `runs` (or a triage step's `model_calls`) and its
// own open-call count; nothing here reads a clock, a store or anything a sandbox sends. Spend is
// integer micro-dollars. Moved from route-anthropic `caps.ts` by V7-0.
import { MAX_OPEN_CALLS, type MeterMode, type ModelRefusal, toMicros } from '@asf/api';

/** Count mode's cap: two calls per `maxTurns` (cost, ours). Triage: 2 × `triageTurns`. */
export function callCap(maxTurns: number): number {
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new Error('maxTurns must be a positive integer');
  return 2 * maxTurns;
}

export interface AdmitFacts {
  mode: MeterMode;
  /** The run's stored sum (`runs.spend_usd`, or the triage step's calls), micro-dollars. */
  spentMicros: bigint;
  /** `limits.maxBudgetUsd` (usage mode). */
  maxBudgetUsd: number;
  /** Calls admitted so far for the run (open ones included). */
  calls: number;
  /** `callCap(maxTurns)` (count mode). */
  callCap: number;
  /** Calls admitted and not yet recorded. */
  openCalls: number;
}

/**
 * Refuses at the cap: usage mode when the stored sum reaches `maxBudgetUsd`, count mode when the
 * calls reach the call cap; and a fifth open call (`open-calls`, answered 429: the harness may
 * wait). Overshoot past the dollar cap is therefore at most the calls already open: four. It never
 * looks at the month (a running step finishes inside its own limits).
 */
export function admit(
  f: AdmitFacts,
): { ok: true } | { ok: false; reason: Extract<ModelRefusal, 'run-cap' | 'call-cap' | 'open-calls'> } {
  if (f.mode === 'usage') {
    if (f.spentMicros >= toMicros(f.maxBudgetUsd)) return { ok: false, reason: 'run-cap' };
  } else if (f.calls >= f.callCap) {
    return { ok: false, reason: 'call-cap' };
  }
  if (f.openCalls >= MAX_OPEN_CALLS) return { ok: false, reason: 'open-calls' };
  return { ok: true };
}

/** A cap refusal or drift ends the step from outside, by the kill path (plan 3.2); `open-calls` does not. */
export function endsStep(reason: ModelRefusal): boolean {
  return reason === 'run-cap' || reason === 'call-cap' || reason === 'drift';
}
