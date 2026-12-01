// Item states of agent-raised items (plan-v0.5 §3.3; inv-38): no new state. Undecided is
// `created` or `triaged`, or `failed` before anyone accepted it (its triage failed; review F1);
// open is every state but `merged` and `cancelled`; closed is `cancelled` with a reason. `close`
// and the daily expiry move undecided items only.
import type { ItemState } from '@asf/api';
import { DAY_MS } from './admission.js';
import {
  type ItemOrigin,
  NOT_OPEN_ITEM_STATES,
  PERSON_CLOSE_REASONS,
  type PersonCloseReason,
  isUndecidedItem,
  RAISED_EXPIRY_DAYS,
  UNDECIDED_ITEM_STATES,
} from './proposed-contract.js';

/** The states in which any agent item is undecided; `isUndecidedItem` adds an unaccepted `failed` one. */
export function isUndecided(state: ItemState): boolean {
  return (UNDECIDED_ITEM_STATES as readonly string[]).includes(state);
}

export function isOpen(state: ItemState): boolean {
  return !(NOT_OPEN_ITEM_STATES as readonly string[]).includes(state);
}

export type CloseError = 'not-found' | 'not-agent-raised' | 'already-decided' | 'bad-reason';

/**
 * `close {key, reason}` (3.3): an agent-raised item that no person has decided, with a reason a
 * person may give (`expired` is the tick's alone). The store runs this under the item's row lock.
 */
export function closeCheck(
  item: { origin: ItemOrigin; state: ItemState; accepted: boolean } | null,
  reason: string,
): { ok: true; reason: PersonCloseReason } | { ok: false; error: CloseError } {
  if (!(PERSON_CLOSE_REASONS as readonly string[]).includes(reason)) return { ok: false, error: 'bad-reason' };
  if (item === null) return { ok: false, error: 'not-found' };
  if (item.origin !== 'agent') return { ok: false, error: 'not-agent-raised' };
  if (!isUndecidedItem(item)) return { ok: false, error: 'already-decided' };
  return { ok: true, reason: reason as PersonCloseReason };
}

/** Items created at or before this instant are due to expire (3.3: after 14 days). */
export function expiryCutoff(now: Date): Date {
  return new Date(now.getTime() - RAISED_EXPIRY_DAYS * DAY_MS);
}

/** The daily tick closes an item as `expired` only when it is agent-raised, undecided, public and old. */
export function expiryDue(
  item: { origin: ItemOrigin; state: ItemState; accepted: boolean; private: boolean; createdAt: Date },
  now: Date,
): boolean {
  return (
    item.origin === 'agent' &&
    !item.private &&
    isUndecidedItem(item) &&
    item.createdAt.getTime() <= expiryCutoff(now).getTime()
  );
}

/**
 * Invariant 38, the first half: an agent-raised item starts no run (no trigger, no `retry`) until
 * a person has accepted its brief; only `factory accept` on the CLI starts one. Triage is the only
 * step before that, and it has no tools.
 */
export function mayStartRun(
  item: { origin: ItemOrigin; accepted: boolean },
  via: 'cli-accept' | 'other-door-accept' | 'trigger' | 'retry',
): boolean {
  if (via === 'other-door-accept') return false; // decision 24: accept completes on the CLI only
  if (item.origin === 'person') return true;
  return via === 'cli-accept' || (via === 'retry' && item.accepted);
}
