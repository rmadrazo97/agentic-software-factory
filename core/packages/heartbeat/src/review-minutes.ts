// Review minutes (cost "The two inputs"; delivery number 7). Forge review events on a pull request,
// grouped into sessions: one person's events on one pull request with gaps up to 10 minutes
// (cost's default, ours). Labelled "forge-visible minutes, a floor": local testing and triage are
// missed (cost spike 2 checks it against a week of hand-timed reviews).

import type { ReviewEventFact } from './proposed-contract.js';
import { inWindow, type Window } from './time.js';

/** Events further apart than this start a new session (cost: "gaps up to 10 minutes"). */
export const SESSION_GAP_MINUTES = 10;

/**
 * A session's minutes: last event minus first, but at least this much *(ours)*: a lone event
 * (one approval) is real review time the forge cannot see, and zero would make it vanish.
 */
export const SESSION_MIN_MINUTES = 1;

export interface ReviewMinutes {
  /** Σ session minutes, rounded to 0.1. */
  minutes: number;
  sessions: number;
  /** Distinct reviewers among the counted events: the three-reviewer rule, never output per person. */
  reviewers: number;
}

/** Groups the window's events into sessions. Events outside the window are ignored. */
export function reviewMinutes(events: readonly ReviewEventFact[], window: Window): ReviewMinutes {
  const groups = new Map<string, number[]>();
  const reviewers = new Set<string>();
  for (const e of events) {
    if (!inWindow(e.at, window)) continue;
    reviewers.add(e.reviewer);
    const k = JSON.stringify([e.app, e.prNumber, e.reviewer]);
    const list = groups.get(k) ?? [];
    list.push(e.at.getTime());
    groups.set(k, list);
  }
  const gapMs = SESSION_GAP_MINUTES * 60_000;
  let ms = 0;
  let sessions = 0;
  for (const times of groups.values()) {
    times.sort((a, b) => a - b);
    let first = times[0] as number;
    let last = first;
    const close = (): void => {
      sessions += 1;
      ms += Math.max(SESSION_MIN_MINUTES * 60_000, last - first);
    };
    for (const t of times.slice(1)) {
      if (t - last <= gapMs) {
        last = t;
      } else {
        close();
        first = t;
        last = t;
      }
    }
    close();
  }
  return { minutes: Math.round(ms / 6_000) / 10, sessions, reviewers: reviewers.size };
}
