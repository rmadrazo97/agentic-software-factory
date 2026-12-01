// The `session` lane's review slots (v0.2 §3.1, §3.2). Pure: forge facts and the applied config
// in, slots out. Nothing about a session is stored, so this is recomputed on every read.
import { type EffectiveConfig, isFactoryBranch, ShaSchema, sessionKeyOfBranch } from '@asf/api';
import type { Pr } from '@asf/seams';
import type { SessionLanePr } from '../context.js';

/** The lane number could not be read: no slot is granted (fail closed, invariant 16). */
export class LaneUnreadable extends Error {
  override readonly name = 'LaneUnreadable';
  constructor(readonly why: 'no-applied-config' | 'unknown-app' | 'bad-lane-number' | 'bad-pr') {
    super(`session lane unreadable: ${why}`);
  }
}

/**
 * The lane number: `min(attended.maxOpenPRs, ceilings.maxOpenPRs)`. No `attended` lane is 0
 * (§12 call 8). A value that is not a non-negative integer throws: no slot is ever guessed.
 */
export function laneMax(config: EffectiveConfig): number {
  const ceiling = config.policy.ceilings.maxOpenPRs;
  if (!Number.isSafeInteger(ceiling) || ceiling < 0) throw new LaneUnreadable('bad-lane-number');
  if (config.attended === null) return 0;
  const n = config.attended.maxOpenPRs;
  if (!Number.isSafeInteger(n) || n < 0) throw new LaneUnreadable('bad-lane-number');
  return Math.min(n, ceiling);
}

/**
 * Whether an open pull request counts in the lane (§3.1 author rule, §3.2 steps 1 and 3): open,
 * not a draft, authored by the configured owner and not by the App (whose branches are all
 * `factory/**`). Any head branch counts, so an owner pull request with no item holds a slot too.
 */
export function countsInLane(pr: Pr, ownerId: number): boolean {
  return pr.state === 'open' && !pr.draft && pr.authorId === ownerId && !isFactoryBranch(pr.headRef);
}

/**
 * The item key of a lane pull request (§3.1): head branch exactly `session/<key>`, and that branch
 * in the app's own repo at the same SHA (so a fork's head of the same name never maps to an item).
 */
export function itemKeyOf(pr: Pr, branches: ReadonlyMap<string, string>): string | null {
  const key = sessionKeyOfBranch(pr.headRef);
  if (key === null) return null;
  return branches.get(pr.headRef) === pr.headSha ? key : null;
}

/**
 * The slot function (§3.2): lane pull requests ordered by number; the first `max` hold a slot,
 * the rest wait with `ahead` = their place in the queue (1 for the first waiting one).
 * Throws on a pull request whose number or head cannot be trusted (the whole lane fails closed).
 */
export function assignSlots(
  open: readonly Pr[],
  ownerId: number,
  max: number,
  branches: ReadonlyMap<string, string>,
): SessionLanePr[] {
  const lane = open.filter((p) => countsInLane(p, ownerId));
  for (const p of lane) {
    if (!Number.isSafeInteger(p.number) || p.number <= 0 || !ShaSchema.safeParse(p.headSha).success)
      throw new LaneUnreadable('bad-pr');
  }
  const numbers = new Set(lane.map((p) => p.number));
  if (numbers.size !== lane.length) throw new LaneUnreadable('bad-pr');
  return [...lane]
    .sort((a, b) => a.number - b.number)
    .map((pr, i) => {
      const held = i < max;
      return { pr, itemKey: itemKeyOf(pr, branches), slot: held ? 'held' : 'waiting', ahead: held ? 0 : i - max + 1 };
    });
}
