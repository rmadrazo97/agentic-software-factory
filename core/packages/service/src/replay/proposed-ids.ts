// The two api names `release-replay.ts` needs (plan-v0.8 §5 `states.ts` and `ids.ts`), apart from
// `proposed-contract.ts` so the vendored module imports nothing that imports it back. Part of the
// proposed contract (`core/.build/requests/ahead-v08-replay.md` items 1 and 2).
import { z } from 'zod';

/**
 * plan-v0.8 §5 `states.ts` `LEVELS`, renamed (`export.ts` already exports `LEVELS`; see
 * `ahead-v0.8-merge.md` collision 2). A person's level from host teams; null is a non-member.
 */
export const RELEASE_LEVELS = ['ship', 'build', 'propose'] as const;
export type ReleaseLevel = (typeof RELEASE_LEVELS)[number];

/** plan-v0.8 3.2: `WorkItemKeySchema` widened to `<keyPrefix>-<n>`; `ASF-n` still parses. */
export const TrackerKeySchema = z.string().regex(/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/);
