// The digest's one line in a week with alerts (security README, flood control; telemetry "Alerts";
// SEC-2: a benign verdict is one digest count and nothing else). Counts from the run log's fixed
// facts and TRG's intake counts: no text. Proposed home: `service/src/digest/alerts.ts`.
import type { AlertWeekCounts } from '../contract.js';

/** One `alert`-triggered run of the week, as the run log records it. */
export interface AlertRunFact {
  readonly trigger: string;
  /** Ended without an error (`succeeded`), or not. A failed run is counted as an alert only. */
  readonly ended: 'succeeded' | 'failed' | 'cancelled';
  /** What its one `raise` call came to. `none`: it did not call the tool (the model judged it benign). */
  readonly raise: 'none' | 'new' | 'occurrence' | 'refused-cap' | 'refused-other';
}

export interface AlertWeekInput {
  /** Deliveries TRG accepted for the week (each queued one run). */
  readonly accepted: number;
  /** Deliveries TRG refused over the per-source hourly cap (TRG-6). */
  readonly cappedDeliveries: number;
  readonly runs: readonly AlertRunFact[];
}

const n = (v: number): number => (Number.isSafeInteger(v) && v > 0 ? v : 0);

export function tallyAlertWeek(i: AlertWeekInput): AlertWeekCounts {
  const runs = i.runs.filter((r) => r.trigger === 'alert');
  const benign = runs.filter((r) => r.ended === 'succeeded' && r.raise === 'none').length;
  const raised = runs.filter((r) => r.raise === 'new' || r.raise === 'occurrence').length;
  const refusedByCap = runs.filter((r) => r.raise === 'refused-cap').length;
  return Object.freeze({
    alerts: n(i.accepted) + n(i.cappedDeliveries),
    benign,
    raised,
    capped: n(i.cappedDeliveries) + refusedByCap,
  });
}

/** The line, or null in a week with no alert (the digest then says nothing about alerts). */
export function alertDigestLine(c: AlertWeekCounts): string | null {
  if (c.alerts === 0 && c.capped === 0) return null;
  return `Script alerts: ${c.alerts}; judged benign by a model, not reviewed: ${c.benign ?? 0}; raised: ${c.raised ?? 0}; capped: ${c.capped}.`;
}
