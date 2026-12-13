// GH-115 part 2 (specs/GH-115/2-console-accept-door.md): the console door's decision nonces.
// `status { key }` on the console door issues one: a random single-use value bound to
// (key, version, sha256, door), valid for `DECISION_NONCE_TTL_MS`. A console `accept` must present
// it; the first accept that presents a nonce consumes it, whatever the outcome. A forged or replayed
// browser request has no fresh nonce for that exact brief, so it cannot accept.
//
// Kept in memory, one store per service (keyed by its `Store`): a restart loses every nonce, which
// only makes the owner show the brief again. Nothing here is logged.
import { randomBytes } from 'node:crypto';
import { DECISION_NONCE_TTL_MS, type DoorKind } from '@asf/api';
import type { ServiceContext } from '../context.js';

/**
 * What a nonce is bound to. GH-115 part 3: an item with no draft (a running or parked item) gets
 * a nonce bound to `(key, null, null, door)`.
 */
export interface NonceBinding {
  key: string;
  version: number | null;
  sha256: string | null;
  door: DoorKind;
}

interface Entry extends NonceBinding {
  expiresAt: number;
}

/** At most this many live nonces; the oldest goes first beyond it. */
export const MAX_LIVE_NONCES = 1024;

export interface DecisionNonces {
  /** A new nonce for `b`, valid for `DECISION_NONCE_TTL_MS` from `now`. */
  issue(b: NonceBinding, now: Date): string;
  /**
   * Consumes `nonce` and says whether it was live and bound to exactly `b`. A nonce is gone after
   * this call, whatever the answer: it can never be presented twice.
   */
  consume(nonce: string, b: NonceBinding, now: Date): boolean;
  /**
   * GH-115 part 3: consumes `nonce` like `consume`, and says whether it was live and `fits` its
   * binding (for `cancel` and `answer`, which check the version and hash only when it holds them).
   */
  consumeIf(nonce: string, now: Date, fits: (b: Readonly<NonceBinding>) => boolean): boolean;
}

export function createDecisionNonces(max: number = MAX_LIVE_NONCES): DecisionNonces {
  const live = new Map<string, Entry>();
  function prune(now: number): void {
    for (const [n, e] of live) if (e.expiresAt <= now) live.delete(n);
    while (live.size >= max) {
      const oldest = live.keys().next();
      if (oldest.done) break;
      live.delete(oldest.value);
    }
  }
  function consumeIf(nonce: string, now: Date, fits: (b: Readonly<NonceBinding>) => boolean): boolean {
    const e = live.get(nonce);
    if (e === undefined) return false;
    live.delete(nonce);
    return e.expiresAt > now.getTime() && fits({ key: e.key, version: e.version, sha256: e.sha256, door: e.door });
  }
  return {
    issue(b, now) {
      prune(now.getTime());
      const nonce = randomBytes(32).toString('base64url');
      live.set(nonce, {
        key: b.key,
        version: b.version,
        sha256: b.sha256,
        door: b.door,
        expiresAt: now.getTime() + DECISION_NONCE_TTL_MS,
      });
      return nonce;
    },
    consume(nonce, b, now) {
      return consumeIf(
        nonce,
        now,
        (e) => e.key === b.key && e.version === b.version && e.sha256 === b.sha256 && e.door === b.door,
      );
    },
    consumeIf,
  };
}

const byStore = new WeakMap<object, DecisionNonces>();

/** The service's nonce store (one per `ctx.store`, so `status` and `accept` share it). */
export function decisionNoncesOf(ctx: Pick<ServiceContext, 'store'>): DecisionNonces {
  let n = byStore.get(ctx.store);
  if (n === undefined) {
    n = createDecisionNonces();
    byStore.set(ctx.store, n);
  }
  return n;
}
