// The curator's switch (plan-v1.x CUR "Seam, switch"): a `schedule` lane naming
// `core:context-review`. Absent means off: nothing is scanned and nothing is proposed.
import { CURATOR_AGENT, CURATOR_MAX_OPEN_PRS, CURATOR_TRIGGER } from '@asf/api';

/** The fields of a factory lane this module reads (structurally the spec's `Lane`). */
export interface LaneLike {
  readonly triggers: readonly string[];
  readonly agent?: string;
  readonly maxOpenPRs?: number;
}

export type CuratorSwitch =
  | { on: true; lane: string; maxOpenPRs: number }
  | { on: false; reason: 'no-lane' | 'app-trigger-absent' | 'zero-budget' };

/**
 * On only when a lane has the `schedule` trigger and names `core:context-review`, and, when the
 * app's Policy triggers are given, they list `schedule`. The budget is the lane's `maxOpenPRs`,
 * capped at one (CUR-2): a lane that says more still gets one open curator pull request per repo.
 * Several matching lanes are still one curator; the first by name is reported.
 */
export function curatorSwitch(
  lanes: Readonly<Record<string, LaneLike>> | undefined,
  appTriggers?: readonly string[],
): CuratorSwitch {
  const names = Object.keys(lanes ?? {}).sort();
  const match = names.find((n) => {
    const l = (lanes as Record<string, LaneLike>)[n] as LaneLike;
    return l.triggers.includes(CURATOR_TRIGGER) && l.agent === CURATOR_AGENT;
  });
  if (match === undefined) return { on: false, reason: 'no-lane' };
  if (appTriggers !== undefined && !appTriggers.includes(CURATOR_TRIGGER)) {
    return { on: false, reason: 'app-trigger-absent' };
  }
  const lane = (lanes as Record<string, LaneLike>)[match] as LaneLike;
  const budget = Math.min(lane.maxOpenPRs ?? CURATOR_MAX_OPEN_PRS, CURATOR_MAX_OPEN_PRS);
  if (!(budget >= 1)) return { on: false, reason: 'zero-budget' };
  return { on: true, lane: match, maxOpenPRs: budget };
}
