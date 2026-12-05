// The tracker repo's privacy (plan-v0.8 3.2: "if any app repo is private, the tracker must be
// private"; v0.8 security review 2). An event item names an open advisory and its severity, a
// request item holds a member's words, and "Merged" links the app's pull request: none of it may
// land in a public tracker while an app is private. The guard wraps the tracker the service uses:
// every write and every poll first reads the tracker repo's visibility (`Forge.installation`,
// `private` is true for private and internal repos), and refuses while it is public and any app
// repo is private, or anything is unreadable (fail closed). Reads of one item (`facts`, `rawText`,
// `authorOf`, `url`) pass: they publish nothing.
import type { Repo } from '@asf/api';
import { type Forge, type Tracker, TrackerError } from '@asf/seams';

/** Why the tracker may not be used now; `ok`: it may. */
export type TrackerPrivacy = 'ok' | 'public' | 'unreadable';

export interface TrackerPrivacyDeps {
  forge: Pick<Forge, 'installation'>;
  /** `DeployConfig.tracker.repo`. */
  trackerRepo: Repo;
  /** The applied config's app repos; null when none is applied (then only a private tracker passes). */
  appRepos: () => readonly Repo[] | null;
  /** Fixed-text warnings (never a repo name). */
  warn?: (event: 'tracker.public-refused' | 'tracker.privacy-unreadable') => void;
}

/** The fixed text of a refusal; never a repo name. */
export const TRACKER_PUBLIC_MESSAGE = 'the tracker repository is public while an app repository is private';

/** Whether the tracker may be written or polled now. */
export async function trackerPrivacy(d: TrackerPrivacyDeps): Promise<TrackerPrivacy> {
  try {
    if ((await d.forge.installation(d.trackerRepo)).private === true) return 'ok';
  } catch {
    return 'unreadable';
  }
  const apps = d.appRepos();
  if (apps === null) return 'public';
  for (const repo of apps) {
    try {
      if ((await d.forge.installation(repo)).private !== false) return 'public';
    } catch {
      return 'unreadable';
    }
  }
  return 'ok';
}

/**
 * `t` with `create`, `changedSince` and `setMerged` behind `trackerPrivacy`: a refusal throws
 * `TrackerError('unavailable')` before the adapter is called, so every caller fails closed as for
 * a tracker that is down (nothing is created, the poll's cursor does not move, no label is set).
 */
export function privateTracker(t: Tracker, d: TrackerPrivacyDeps): Tracker {
  async function guard(): Promise<void> {
    const p = await trackerPrivacy(d);
    if (p === 'ok') return;
    d.warn?.(p === 'public' ? 'tracker.public-refused' : 'tracker.privacy-unreadable');
    throw new TrackerError(
      'unavailable',
      p === 'public' ? TRACKER_PUBLIC_MESSAGE : 'the tracker repository visibility could not be read',
    );
  }
  return {
    get keyPrefix() {
      return t.keyPrefix;
    },
    async create(i) {
      await guard();
      return t.create(i);
    },
    facts: t.facts.bind(t),
    async changedSince(cursor) {
      await guard();
      return t.changedSince(cursor);
    },
    // Passed through unchanged (inv-72: only `items/text.ts` calls it).
    rawText: t.rawText.bind(t),
    async setMerged(key, prUrl, opts) {
      await guard();
      return opts ? t.setMerged(key, prUrl, opts) : t.setMerged(key, prUrl);
    },
    authorOf: t.authorOf.bind(t),
    url: t.url.bind(t),
    // AU-2: a status comment is a write (guarded); reading comments publishes nothing (passed).
    ...(t.comment
      ? {
          async comment(key: string, body: string) {
            await guard();
            return t.comment?.(key, body);
          },
        }
      : {}),
    ...(t.comments ? { comments: t.comments.bind(t) } : {}),
    // AU-1: reading the accept signals publishes nothing (passed through).
    ...(t.acceptSignals ? { acceptSignals: t.acceptSignals.bind(t) } : {}),
  };
}
