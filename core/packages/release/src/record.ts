// The release record (plan-v0.8 3.6; operator model "Releases: two rings") and the stable channel.
//
// One record per release. It holds codes, counts, timestamps, digests and opaque person IDs: no
// free text, so it can be copied into release notes and the fleet list as it is. The schema
// re-checks every promotion rule, so a hand-edited record that skipped a ring, shortened the soak
// or hid an ERROR page does not parse.

import { ShaSchema, TimestampSchema } from '@asf/api';
import { z } from 'zod';
import { PersonIdSchema } from './proposed-contract.js';
import { compareVersions, ImageDigestSchema, ReleaseVersionSchema } from './version.js';

export const DAY_MS = 86_400_000;

/** Operator model: a release ages 7 days on ring 0; a security release keeps one day. */
export const SOAK_DAYS = { regular: 7, security: 1 } as const;

/** Ring-0 signals must have been read within this long before a promotion (ours). */
export const SIGNAL_FRESHNESS_MS = 60 * 60 * 1000;

export const RELEASE_KINDS = ['regular', 'security'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];

/**
 * Where a release is. `published`: built, on no ring. `ring0`: on our own factory. `stable`: ring 1,
 * offered to every client through the stable channel. `halted`: a signal or a person stopped it;
 * terminal, so the fix is a new release. There is no third ring (operator model: not built).
 */
export const RELEASE_STATES = ['published', 'ring0', 'stable', 'halted'] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];

export const HALT_REASONS = ['error-page', 'failed-runs-rose', 'manual'] as const;
export type HaltReason = (typeof HALT_REASONS)[number];

const Count = z.number().int().nonnegative().max(1_000_000_000);

/** Failed and total runs over one window. */
export const RunCountsSchema = z
  .object({ failedRuns: Count, totalRuns: Count })
  .strict()
  .refine((c) => c.failedRuns <= c.totalRuns, { message: 'failedRuns exceeds totalRuns' });
export type RunCounts = z.infer<typeof RunCountsSchema>;

/** The previous stable release's ring-0 counts: the reference for "no rise in failed runs". */
export const BaselineSchema = z
  .object({ version: ReleaseVersionSchema, failedRuns: Count, totalRuns: Count })
  .strict()
  .refine((c) => c.failedRuns <= c.totalRuns, { message: 'failedRuns exceeds totalRuns' });
export type Baseline = z.infer<typeof BaselineSchema>;

/** What ring 0 showed while the release soaked; release notes carry these numbers. */
export const SoakSchema = z
  .object({
    from: TimestampSchema,
    to: TimestampSchema,
    errorPages: Count,
    failedRuns: Count,
    totalRuns: Count,
    baseline: BaselineSchema.nullable(),
  })
  .strict();
export type Soak = z.infer<typeof SoakSchema>;

export const PromotionSchema = z
  .object({ at: TimestampSchema, by: PersonIdSchema, secondPerson: z.boolean() })
  .strict();

export const HaltSchema = z.object({ at: TimestampSchema, reason: z.enum(HALT_REASONS) }).strict();

const ReleaseRecordShape = z
  .object({
    schema: z.literal(1),
    version: ReleaseVersionSchema,
    kind: z.enum(RELEASE_KINDS),
    image: z.object({ digest: ImageDigestSchema }).strict(),
    packCommit: ShaSchema,
    publishedAt: TimestampSchema,
    /** The person of ours who cut the release. */
    cutBy: PersonIdSchema,
    state: z.enum(RELEASE_STATES),
    ring0: z.object({ deployedAt: TimestampSchema }).strict().nullable(),
    soak: SoakSchema.nullable(),
    promotion: PromotionSchema.nullable(),
    halt: HaltSchema.nullable(),
  })
  .strict();

/**
 * True when the failed-run rate rose against the baseline. With no baseline (the first release
 * ever promoted), any failed run is a rise. Cross-multiplied, so no float rounding decides it.
 */
export function failedRunsRose(window: RunCounts, baseline: RunCounts | null): boolean {
  if (baseline === null) return window.failedRuns > 0;
  return window.failedRuns * baseline.totalRuns > baseline.failedRuns * window.totalRuns;
}

const t = (iso: string): number => Date.parse(iso);

export const ReleaseRecordSchema = ReleaseRecordShape.superRefine((r, ctx) => {
  const bad = (message: string): void => {
    ctx.addIssue({ code: 'custom', message });
  };
  const hasRing0 = r.ring0 !== null;
  switch (r.state) {
    case 'published':
      if (hasRing0 || r.soak || r.promotion || r.halt) bad('a published release has no ring, soak, promotion or halt');
      break;
    case 'ring0':
      if (!hasRing0 || r.promotion || r.halt) bad('a ring-0 release has ring0 and no promotion or halt');
      break;
    case 'halted':
      if (!r.halt || r.promotion) bad('a halted release has a halt and no promotion');
      break;
    case 'stable':
      if (!hasRing0 || !r.soak || !r.promotion || r.halt) bad('a stable release has ring0, soak and promotion');
      break;
  }
  if (r.ring0 && t(r.ring0.deployedAt) < t(r.publishedAt)) bad('ring 0 before publication');
  if (r.halt) {
    const floor = r.ring0 ? t(r.ring0.deployedAt) : t(r.publishedAt);
    if (t(r.halt.at) < floor) bad('halt before the release reached its ring');
  }
  if (r.soak) {
    if (!r.ring0) bad('a soak needs ring 0');
    else if (t(r.soak.from) !== t(r.ring0.deployedAt)) bad('the soak window starts at the ring-0 deploy');
    if (t(r.soak.to) < t(r.soak.from)) bad('the soak window ends before it starts');
    if (r.soak.failedRuns > r.soak.totalRuns) bad('failedRuns exceeds totalRuns');
  }
  if (r.state === 'stable' && r.ring0 && r.soak && r.promotion) {
    const at = t(r.promotion.at);
    if (at - t(r.ring0.deployedAt) < SOAK_DAYS[r.kind] * DAY_MS) bad('promoted before the soak ended');
    if (t(r.soak.to) > at) bad('soak window ends after the promotion');
    if (at - t(r.soak.to) > SIGNAL_FRESHNESS_MS) bad('ring-0 signals were stale at promotion');
    if (r.soak.errorPages !== 0) bad('promoted with an ERROR page on ring 0');
    if (r.soak.totalRuns === 0) bad('promoted with no runs on ring 0');
    if (r.soak.baseline && r.soak.baseline.totalRuns === 0) bad('baseline with no runs');
    if (r.soak.baseline && compareVersions(r.soak.baseline.version, r.version) >= 0) bad('baseline is not older');
    if (failedRunsRose(r.soak, r.soak.baseline)) bad('promoted with a rise in failed runs');
    if (r.promotion.secondPerson !== (r.promotion.by !== r.cutBy)) bad('secondPerson disagrees with cutBy');
  }
});
export type ReleaseRecord = z.infer<typeof ReleaseRecordSchema>;

/** One move of the stable channel. */
export const ChannelEntrySchema = z
  .object({ version: ReleaseVersionSchema, digest: ImageDigestSchema, movedAt: TimestampSchema })
  .strict();
export type ChannelEntry = z.infer<typeof ChannelEntrySchema>;

/**
 * The stable channel: every promotion in order, the last one current. Versions strictly rise,
 * times never go back and a digest appears once, so the channel cannot be moved backwards
 * (a rollback is the client's `git revert` of the update pull request, agents "Upgrades").
 */
export const StableChannelSchema = z
  .object({ schema: z.literal(1), history: z.array(ChannelEntrySchema).min(1) })
  .strict()
  .superRefine((c, ctx) => {
    const digests = new Set<string>();
    c.history.forEach((e, i) => {
      if (digests.has(e.digest)) ctx.addIssue({ code: 'custom', message: 'a digest appears twice' });
      digests.add(e.digest);
      const prev = c.history[i - 1];
      if (!prev) return;
      if (compareVersions(e.version, prev.version) <= 0)
        ctx.addIssue({ code: 'custom', message: 'versions must rise' });
      if (t(e.movedAt) < t(prev.movedAt)) ctx.addIssue({ code: 'custom', message: 'moves go back in time' });
    });
  });
export type StableChannel = z.infer<typeof StableChannelSchema>;
