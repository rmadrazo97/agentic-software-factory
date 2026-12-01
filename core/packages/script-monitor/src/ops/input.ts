// SEC-1 on the service side: the `alert` run's step input is built from TRG's accepted fields and
// nothing else, and its mount withholds the script copies. Pure functions; the service's alert lane
// (TRG wave B) calls them. Proposed home: `service/src/triggers/alert.ts` (request §3).
import { AppNameSchema, LaneNameSchema, matchAny, ScanInputSchema, ShaSchema } from '@asf/api';
import {
  ALERT_RUN_WITHHELD,
  type AlertWakeUpLike,
  SCRIPT_MONITOR_ALERT_FIELDS,
  SCRIPT_TRIAGE_AGENT,
  type ScriptAlertScanInput,
} from '../contract.js';
import { ITEM_ID_RE } from '../sensor/layout.js';

const HEX64 = /^[0-9a-f]{64}$/;
const DIGITS = /^[0-9]{1,20}$/;
/** TRG's alert delivery ID pattern. */
const DELIVERY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SOURCE_RE = /^[a-z][a-z0-9-]{0,31}$/;

const count = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;

/** Where the alert lands: the app, its `alert` lane, and the app commit the run reads. */
export interface AlertLaneRef {
  readonly app: string;
  readonly lane: string;
  readonly commit: string;
}

/**
 * The `scan` step input (D3, `trigger: 'alert'`) for one script alert, or null when the wake-up is
 * not exactly a script-monitor alert (an extra or missing field, or a value outside SEC's tighter
 * shapes) or the lane is not well formed. Null means no run.
 */
export function alertStepInput(at: AlertLaneRef, wake: AlertWakeUpLike): ScriptAlertScanInput | null {
  const { app, lane, commit } = at;
  if (!AppNameSchema.safeParse(app).success) return null;
  if (!LaneNameSchema.safeParse(lane).success || !ShaSchema.safeParse(commit).success) return null;
  if (wake.kind !== 'alert' || !SOURCE_RE.test(wake.source) || !DELIVERY_RE.test(wake.deliveryId)) return null;
  const f = wake.fields;
  const names = Object.keys(f).sort().join(',');
  if (names !== Object.keys(SCRIPT_MONITOR_ALERT_FIELDS).sort().join(',')) return null;
  const { script, old_hash, new_hash, sensor_run, pr, old_bytes, new_bytes, new_host, critical } = f as Record<
    string,
    unknown
  >;
  if (typeof script !== 'string' || !ITEM_ID_RE.test(script)) return null;
  if (typeof old_hash !== 'string' || !HEX64.test(old_hash)) return null;
  if (typeof new_hash !== 'string' || !HEX64.test(new_hash) || new_hash === old_hash) return null;
  if (typeof sensor_run !== 'string' || !DIGITS.test(sensor_run)) return null;
  if (!count(pr, 1) || !count(old_bytes, 0) || !count(new_bytes, 0)) return null;
  if (typeof new_host !== 'boolean' || typeof critical !== 'boolean') return null;
  const input = {
    kind: 'scan' as const,
    app,
    lane,
    agent: SCRIPT_TRIAGE_AGENT,
    commit,
    trigger: 'alert' as const,
    alert: Object.freeze({
      source: wake.source,
      alertId: wake.deliveryId,
      fields: Object.freeze({ script, old_hash, new_hash, sensor_run, pr, old_bytes, new_bytes, new_host, critical }),
    }),
  };
  // The api shape holds too (TRG-1's field kinds and caps): a run is never started on less.
  return ScanInputSchema.safeParse(input).success ? Object.freeze(input) : null;
}

/** True when a repo path must not enter an `alert` run's mount (SEC-1), besides `dataBoundaries.deny`. */
export function withheldFromAlertRun(path: string): boolean {
  // Folded too: a checkout on a case-insensitive file system serves `.GitHub/...` as the same file.
  return matchAny(ALERT_RUN_WITHHELD, path) || matchAny(ALERT_RUN_WITHHELD, path.normalize('NFC').toLowerCase());
}

/** The mount's paths minus the withheld ones (the mount builder's filter for an `alert` run). */
export function alertRunMount(paths: readonly string[], deny: readonly string[]): string[] {
  return paths.filter((p) => !withheldFromAlertRun(p) && !matchAny(deny, p));
}
