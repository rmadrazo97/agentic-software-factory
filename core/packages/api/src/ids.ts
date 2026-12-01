import { z } from 'zod';

/** A forge repository. Owner and name follow GitHub's character rules. */
export const RepoSchema = z
  .object({
    owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
    name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  })
  .strict();
export type Repo = z.infer<typeof RepoSchema>;

/**
 * Work-item key, `<prefix>-<n>`, n ≥ 1. v0.8 (plan-v0.8 3.2): the prefix is the tracker's
 * (`DeployConfig.tracker.keyPrefix`, default `GH`), so `ASF-<n>` (the v0.1 store's keys and the Ring 0
 * mapping) still parses. A key is never written as `#n` (a commit text could close the item).
 */
export const WORK_ITEM_KEY_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/;
/** v0.8: a key prefix, the part before the dash. */
export const KEY_PREFIX_RE = /^[A-Z][A-Z0-9]{1,9}$/;
/** The key's text without anchors, for patterns that embed it (tokens, mask, branches). */
export const WORK_ITEM_KEY_SOURCE = '[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}';
export const WorkItemKeySchema = z.string().regex(WORK_ITEM_KEY_RE);
export type WorkItemKey = z.infer<typeof WorkItemKeySchema>;

/**
 * v0.8 (plan-v0.8 3.5, call 4 of v0.4): a person as every stored actor names them from v0.8 on,
 * `person_ids.opaque_id`. Never a forge ID or login; `factory-admin forget <id>` drops the link row.
 */
export const PersonIdSchema = z.uuid();
export type PersonId = z.infer<typeof PersonIdSchema>;

/** Row IDs (work items, briefs, runs, steps, texts) are UUIDs; they also satisfy the runner's `[A-Za-z0-9-]+`. */
export const UuidSchema = z.uuid();

/** A git object ID: SHA-1 (40 hex) or SHA-256 (64 hex), lowercase. */
export const ShaSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

/** A lowercase hex SHA-256 digest (brief snapshots, token hashes, file hashes). */
export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** An app name as declared under `apps:` in `.factory/factory.yaml`. */
export const AppNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/);

/** A forge (GitHub) numeric user or app ID. The only identity the service trusts. */
export const ForgeUserIdSchema = z.number().int().positive();

/** A forge login (GitHub username). Display only: decisions use the numeric ID. */
export const ForgeLoginSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/);

/** A git branch name as the factory writes or reads it (no spaces, no `..`, no leading `-`). */
export const BranchNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]+(?<!\/)(?<!\.lock)$/);

/** ISO-8601 timestamp on the wire. */
export const TimestampSchema = z.iso.datetime({ offset: true });
