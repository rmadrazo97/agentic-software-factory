import { z } from 'zod';

/** A forge repository. Owner and name follow GitHub's character rules. */
export const RepoSchema = z
  .object({
    owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
    name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  })
  .strict();
export type Repo = z.infer<typeof RepoSchema>;

/** Work-item key, `ASF-<n>`, n ≥ 1. Allocated by the store, never by a door. */
export const WorkItemKeySchema = z.string().regex(/^ASF-[1-9][0-9]{0,9}$/);
export type WorkItemKey = z.infer<typeof WorkItemKeySchema>;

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
