// v1.x ACC (plan-v1.x §4 "ACC"; V1x contracts design §3): the accept screen's contracts. The page is
// the step where `accept` completes for a person with no CLI (decision 24); `factory accept` in a
// terminal stays. Off by default: with `DeployConfig.accept` absent (`AcceptDeployConfigSchema`,
// deploy.ts) no page route is bound and the v0.3 hand-over (`AcceptHandover` without `url`) is
// unchanged (inv-X-1).
import { z } from 'zod';
import { BriefViewSchema } from './actions.js';
import { CredentialNameSchema } from './deploy.js';
import { AppNameSchema, WorkItemKeySchema } from './ids.js';

/** At most this many credential names on one page (identity 44: the list is the consent). */
export const ACCEPT_CREDENTIALS_MAX = 32;

/**
 * What the page reads for one item: a new view, so `status`'s served output does not change
 * (X1). Built from the `status` item view (`item.app`, `brief`) plus the credential names a run of
 * the app gets (`Policy.apps.<app>.credentials`, names only). `brief` null: no draft to accept.
 */
export const AcceptBriefViewSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    brief: BriefViewSchema.nullable(),
    credentials: z.array(CredentialNameSchema).max(ACCEPT_CREDENTIALS_MAX),
  })
  .strict();
export type AcceptBriefView = z.infer<typeof AcceptBriefViewSchema>;

/** `brief.accepted.via` (ACC): set when the accept completed on the page; absent for every other door. */
export const ACCEPT_VIAS = ['page'] as const;
export type AcceptVia = (typeof ACCEPT_VIAS)[number];

/**
 * AU-1: `brief.accepted.via` when the service accepted on the owner's behalf: `rule` (a standing
 * rule, `policy.autoAccept`) or `tracker` (the owner's `/accept` or `factory:accept` on the item's
 * issue). Never a door's: no caller sets them.
 */
export const SERVICE_ACCEPT_VIAS = ['rule', 'tracker'] as const;
export type ServiceAcceptVia = (typeof SERVICE_ACCEPT_VIAS)[number];
