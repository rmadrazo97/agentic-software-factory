// Off unless configured (plan v1.x §1 rule 1, inv-X-1, X-4). Campaigns are off when the `migrate`
// skill is unattached and no scan is scheduled; nothing is planned and no slot is handed out. A
// switch that is half on (a scan with nothing to sweep it) fails closed and names the module.
import type { CampaignDefinition } from './definition.js';
import { checkRecipeLicences } from './licence.js';
import type { CampaignSwitchInput } from './types.js';

export const MODULE = 'campaigns';

export type CampaignSwitch =
  | { state: 'off' }
  | { state: 'misconfigured'; module: typeof MODULE; problems: string[] }
  | { state: 'on'; scan: boolean; settings: CampaignSettings };

/** What planning needs, once the switch is on. */
export interface CampaignSettings {
  approveMerge: { maxLines: number } | null;
  ceilingMaxOpenPRs: number;
}

export function campaignSwitch(input: CampaignSwitchInput | undefined): CampaignSwitch {
  if (!input) return { state: 'off' };
  const scan = input.scanSchedule !== undefined;
  if (!input.migrateAttached && !scan) return { state: 'off' };
  const problems: string[] = [];
  if (!input.migrateAttached) problems.push('a campaign scan is scheduled but the migrate skill is not attached');
  if (scan && (input.scanSchedule as string).trim() === '') problems.push('the scan schedule is empty');
  if (
    input.approveMerge !== null &&
    !(Number.isInteger(input.approveMerge.maxLines) && input.approveMerge.maxLines > 0)
  )
    problems.push('approveMerge.maxLines must be a positive integer');
  if (!(Number.isInteger(input.ceilingMaxOpenPRs) && input.ceilingMaxOpenPRs >= 0))
    problems.push('ceilings.maxOpenPRs must be a non-negative integer');
  if (problems.length > 0) return { state: 'misconfigured', module: MODULE, problems };
  return {
    state: 'on',
    scan,
    settings: { approveMerge: input.approveMerge, ceilingMaxOpenPRs: input.ceilingMaxOpenPRs },
  };
}

/** The size bound every work item is packed under, and why. */
export interface SizeCap {
  maxLines: number;
  maxFiles: number | null;
  /** `approveMerge.maxLines`, or null when there is no approve-merge tier (every item is full review). */
  approveMergeMaxLines: number | null;
}

export type Prepared = { ok: true; cap: SizeCap } | { ok: false; module: typeof MODULE; problems: string[] };

/**
 * Checks one definition against the settings: the size cap (CMP-3: never above `approveMerge.maxLines`;
 * a definition cannot raise it) and the recipe licences (decision L2). Fails closed and names itself.
 */
export function prepareCampaign(definition: CampaignDefinition, settings: CampaignSettings): Prepared {
  const problems: string[] = [];
  const approve = settings.approveMerge?.maxLines ?? null;
  const asked = definition.limits.maxLinesPerItem;
  let maxLines = 0;
  if (approve === null && asked === undefined)
    problems.push(`campaign ${definition.id}: no approve-merge tier, so limits.maxLinesPerItem is required`);
  else maxLines = Math.min(asked ?? Number.POSITIVE_INFINITY, approve ?? Number.POSITIVE_INFINITY);
  if (definition.source.kind === 'openrewrite') {
    for (const r of checkRecipeLicences(definition.source.recipes))
      problems.push(
        `campaign ${definition.id}: recipe module ${r.module}:${r.version} refused (${r.reason}, decision L2)`,
      );
  }
  if (problems.length > 0) return { ok: false, module: MODULE, problems };
  return {
    ok: true,
    cap: { maxLines, maxFiles: definition.limits.maxFilesPerItem ?? null, approveMergeMaxLines: approve },
  };
}
