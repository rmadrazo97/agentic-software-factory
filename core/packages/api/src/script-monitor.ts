// v1.x SEC (V1x contracts design §4; request ahead-v1x-sec §3): what the security pack's script
// monitor needs from api. Types and constants only. An `alert` lane whose agent is
// `security:script-triage` runs a `scan` step (D3): its `alert.fields` are exactly
// `SCRIPT_MONITOR_ALERT_FIELDS` (`ScriptAlertFieldsSchema`); it reads, maybe raises through the
// `raise` tool with `alert` evidence and the key `scriptRaiseKey`, and writes nothing. Nothing here
// is read while no hook source names a script-monitor lane (X1, X3).
import { z } from 'zod';
import { ALERT_HEX_RE, ALERT_ID_RE, type AlertFieldSpec, DeliveryIdSchema } from './triggers.js';

/**
 * The fields a script-monitor hook source declares (`DeployConfig.hooks.sources[].fields`), all
 * required. The sensor sends exactly these; TRG rejects anything else (TRG-1). No field can hold
 * prose, a URL or a script byte (SEC-1).
 */
export const SCRIPT_MONITOR_ALERT_FIELDS = {
  script: { kind: 'id', required: true },
  old_hash: { kind: 'hex', required: true },
  new_hash: { kind: 'hex', required: true },
  sensor_run: { kind: 'id', required: true },
  pr: { kind: 'number', required: true },
  old_bytes: { kind: 'number', required: true },
  new_bytes: { kind: 'number', required: true },
  new_host: { kind: 'bool', required: true },
  critical: { kind: 'bool', required: true },
} as const satisfies Readonly<Record<string, AlertFieldSpec>>;
export type ScriptMonitorField = keyof typeof SCRIPT_MONITOR_ALERT_FIELDS;

const fieldSchema = {
  id: z.string().regex(ALERT_ID_RE),
  hex: z.string().regex(ALERT_HEX_RE),
  number: z.number().int().nonnegative(),
  bool: z.boolean(),
} as const;

/**
 * The `alert.fields` of a `scan` input on a script-monitor source: derived from
 * `SCRIPT_MONITOR_ALERT_FIELDS`, strict, every field required. `@asf/script-monitor`'s
 * `alertStepInput` checks tighter shapes on top (64-hex hashes, a decimal run ID, `pr` ≥ 1).
 */
export const ScriptAlertFieldsSchema = z
  .object(
    Object.fromEntries(
      Object.entries(SCRIPT_MONITOR_ALERT_FIELDS).map(([name, spec]) => [name, fieldSchema[spec.kind]]),
    ) as { [K in ScriptMonitorField]: (typeof fieldSchema)[(typeof SCRIPT_MONITOR_ALERT_FIELDS)[K]['kind']] },
  )
  .strict();
export type ScriptAlertFields = z.infer<typeof ScriptAlertFieldsSchema>;

/**
 * The raise key an alert run must use: one per script and new hash. The service's `alert` evidence
 * check compares it with the run's own alert (`TriggerStore.alertOfRun`).
 */
export function scriptRaiseKey(script: string, newHash: string): string {
  return `script:${script}#${newHash}`;
}

/**
 * Paths withheld from an `alert` run's mount (SEC-1), on top of `dataBoundaries.deny`, matched
 * case-folded: the byte-exact script copies the sensor keeps for people. The rest of
 * `.github/script-monitor/` (inventory, baseline records: IDs, owners, hashes) stays readable.
 */
export const ALERT_RUN_WITHHELD = ['.github/script-monitor/copies/**'] as const;

/** `alert` evidence (`EvidenceSchema`): the delivery ID of the raising run's own alert. */
export const AlertEvidenceSchema = z.object({ kind: z.literal('alert'), alertId: DeliveryIdSchema }).strict();
export type AlertEvidence = z.infer<typeof AlertEvidenceSchema>;

/** At most this many code owners a page names. */
export const PAGE_OWNERS_MAX = 10;

/**
 * The fifth page kind (`PAGE_KINDS`, `alert.raise`; telemetry "Alerts", decision 39): a private
 * raise admitted as a new item from an `alert` run, once per item key (`PagedKeys.claim`). Fixed
 * fields and links only: no title, text, script ID, URL or hash. It stops nothing.
 */
export interface AlertRaisePage {
  readonly kind: 'alert.raise';
  readonly app: string;
  /** The work item key; the dedupe key is never shown. */
  readonly itemKey: string;
  /** The app's code owners (`@login`, `@org/team`), at most `PAGE_OWNERS_MAX`. */
  readonly codeOwners: readonly string[];
  /** The item's page on the factory's own service. */
  readonly link: string;
  /** The rendered line, from a fixed template over the fields above. */
  readonly text: string;
}

/** Item keys already paged (`alert_pages`, insert-only). True the first time a key is claimed. */
export interface PagedKeys {
  claim(itemKey: string): Promise<boolean>;
}
