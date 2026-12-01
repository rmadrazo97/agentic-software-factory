// The crash requeue decision (plan-v0.3 §3.3 step 2, invariant 23). Pure: the inv-23 table.
import { MAX_ATTEMPTS } from '@asf/api';

export type RequeueDecision =
  /**
   * Requeue from `fromSha` (the stored head; null: nothing was pushed). `adoptSha`: the forge head,
   * the run's own commit on top of `fromSha`, becomes the run's head (lifecycle review L1).
   */
  | { kind: 'requeue'; fromSha: string | null; adoptSha?: string }
  /** `failed (interrupted)`: `attempts` used up, or the branch is not where the run left it. */
  | { kind: 'fail'; why: 'attempts' | 'moved' };

/**
 * `attempts`: requeues so far. `stored`: the run's `head_sha`. `forge`: the branch head on the
 * forge now (null: no branch). A run may be queued again only while it has attempts left and the
 * forge holds exactly what the run pushed (or neither holds anything): pushed work is never lost
 * and a branch moved by hand fails closed. `ownOnTop`: the forge head is one commit of this run's
 * own (its `Run:` trailer) whose only parent is the stored head (or `app_commit` when nothing was
 * recorded): a push whose head the crash kept from being recorded. It is adopted, not lost.
 */
export function decideRequeue(i: {
  attempts: number;
  stored: string | null;
  forge: string | null;
  ownOnTop?: boolean;
}): RequeueDecision {
  if (!Number.isSafeInteger(i.attempts) || i.attempts < 0 || i.attempts >= MAX_ATTEMPTS) {
    return { kind: 'fail', why: 'attempts' };
  }
  if (i.stored === i.forge) return { kind: 'requeue', fromSha: i.stored };
  if (i.ownOnTop === true && i.forge !== null) return { kind: 'requeue', fromSha: i.stored, adoptSha: i.forge };
  return { kind: 'fail', why: 'moved' };
}
