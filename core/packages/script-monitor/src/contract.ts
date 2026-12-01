// SEC's contract (plan-v1.x §4 "SEC"). Landed in `@asf/api` with the v1.x wave 2 contracts (V1x
// contracts design §4, D3, D5) and re-exported here; the names this module keeps are below.
// Since D3 an alert run of the script-triage agent is a `scan` step: api's `ScanInput` with
// `trigger: 'alert'` and the nine script-monitor fields replaces SEC's `script-alert` input.
import type { AlertWakeUp, ScanInput, ScriptAlertFields } from '@asf/api';

export {
  ADD_ON_PACKS,
  type AddOnPack,
  ALERT_FIELD_KINDS,
  ALERT_RUN_WITHHELD,
  type AlertEvidence,
  type AlertFieldKind,
  type AlertFieldSpec,
  type AlertFieldValue,
  type AlertRaisePage,
  type AlertWakeUp,
  type AlertWeekCounts,
  PAGE_OWNERS_MAX,
  type PagedKeys,
  SCRIPT_MONITOR_ALERT_FIELDS,
  type ScriptAlertFields,
  ScriptAlertFieldsSchema,
  type ScriptMonitorField,
  scriptRaiseKey,
} from '@asf/api';

/** The agent of a script-monitor `alert` lane (the security pack's card). */
export const SCRIPT_TRIAGE_AGENT = 'security:script-triage' as const;

/** What `alertStepInput` reads of TRG's accepted alert. */
export type AlertWakeUpLike = Pick<AlertWakeUp, 'kind' | 'source' | 'deliveryId' | 'receivedAt' | 'fields'>;

/**
 * The step input of an `alert` run of the script-triage agent (`get_step_input`): api's `scan`
 * input, `trigger: 'alert'`, whose fields are exactly the nine script-monitor fields. Fixed fields
 * only (SEC-1): never the script's bytes, the diff, a URL or a CI artifact.
 */
export type ScriptAlertScanInput = ScanInput & {
  readonly trigger: 'alert';
  readonly agent: typeof SCRIPT_TRIAGE_AGENT;
  readonly alert: { readonly source: string; readonly alertId: string; readonly fields: ScriptAlertFields };
};
