// v0.8 agentic defence (plan-v0.8-security §5 VS-2; security README "Production log watch"): the
// service-side rules for a log-watch `alert` run, beside the script monitor's. The step input is
// built from TRG's accepted fields and nothing else (inv-90): exactly `LOG_WATCH_ALERT_FIELDS`,
// each of its kind, `app` the lane's own. No log line, link or body text exists to pass on.
// Pure functions; the service's alert lane (VS-1's `triggers/alert.ts`) may call them.
import {
  ALERT_DELIVERY_RE,
  ALERT_ID_RE,
  AppNameSchema,
  LaneNameSchema,
  LOG_WATCH_ALERT_FIELDS,
  LogRuleIdSchema,
  type LogWatchField,
  logRaiseKey,
  type ScanInput,
  ScanInputSchema,
  ShaSchema,
} from '@asf/api';
import type { AlertWakeUpLike } from '../contract.js';
import type { AlertLaneRef } from './input.js';

/** The agent of a log-watch `alert` lane (the security pack's card). */
export const LOG_TRIAGE_AGENT = 'security:log-triage' as const;

/** A log alert's six fields as the step serves them. */
export type LogAlertFields = {
  readonly app: string;
  readonly rule: string;
  readonly severity: string;
  readonly count: number;
  readonly window: number;
  readonly alert_id: string;
};

/** The `scan` input of a log-watch `alert` run (`get_step_input`): fixed fields only (inv-90). */
export type LogAlertScanInput = ScanInput & {
  readonly trigger: 'alert';
  readonly agent: typeof LOG_TRIAGE_AGENT;
  readonly alert: { readonly source: string; readonly alertId: string; readonly fields: LogAlertFields };
};

const SOURCE_RE = /^[a-z][a-z0-9-]{0,31}$/;
const FIELD_NAMES = (Object.keys(LOG_WATCH_ALERT_FIELDS) as LogWatchField[]).sort().join(',');
const count = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;

/**
 * The `scan` step input for one log alert, or null (no run) when the wake-up is not exactly a
 * log-watch alert: a missing or extra field, a value outside its shape, or an `app` that is not the
 * lane's own. Whether `rule` is in the app's `rules.yaml` at the protected commit is TRG's check
 * before the alert is accepted (VS-1); this function never reads a file.
 */
export function logAlertStepInput(at: AlertLaneRef, wake: AlertWakeUpLike): LogAlertScanInput | null {
  const { app, lane, commit } = at;
  if (!AppNameSchema.safeParse(app).success) return null;
  if (!LaneNameSchema.safeParse(lane).success || !ShaSchema.safeParse(commit).success) return null;
  if (wake.kind !== 'alert' || !SOURCE_RE.test(wake.source) || !ALERT_DELIVERY_RE.test(wake.deliveryId)) return null;
  const f = wake.fields as Record<string, unknown>;
  if (Object.keys(f).sort().join(',') !== FIELD_NAMES) return null;
  const { rule, severity, window, alert_id } = f;
  if (f.app !== app) return null;
  if (typeof rule !== 'string' || !LogRuleIdSchema.safeParse(rule).success) return null;
  if (typeof severity !== 'string' || !ALERT_ID_RE.test(severity)) return null;
  if (typeof alert_id !== 'string' || !ALERT_ID_RE.test(alert_id)) return null;
  if (!count(f.count, 0) || !count(window, 1)) return null;
  const fields: LogAlertFields = Object.freeze({ app, rule, severity, count: f.count, window, alert_id });
  const input = {
    kind: 'scan' as const,
    app,
    lane,
    agent: LOG_TRIAGE_AGENT,
    commit,
    trigger: 'alert' as const,
    alert: Object.freeze({ source: wake.source, alertId: wake.deliveryId, fields }),
  };
  // The api shape holds too (TRG-1's field kinds and caps): a run is never started on less.
  return ScanInputSchema.safeParse(input).success ? Object.freeze(input) : null;
}

/** The one raise key a log alert run may use: `log:<app>#<rule>` (api `logRaiseKey`). */
export function logAlertRaiseKey(input: Pick<LogAlertScanInput, 'app' | 'alert'>): string {
  return logRaiseKey(input.app, input.alert.fields.rule);
}
