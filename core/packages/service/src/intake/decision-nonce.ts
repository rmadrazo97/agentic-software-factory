// GH-115 part 2 (specs/GH-115/2-console-accept-door.md): the console door's decision nonces.
// `status { key }` on the console door issues one: a random single-use value bound to
// (key, version, sha256, door), valid for `DECISION_NONCE_TTL_MS`. A console `accept` must present
// it; the first accept that presents a nonce consumes it, whatever the outcome. A forged or replayed
// browser request has no fresh nonce for that exact brief, so it cannot accept.
//
// GitHub sign-in §5.1 (plan item 15): a nonce also names the person. `status { key }` asked with the
// signed-in person's GitHub token binds it to that person's verified forge ID; asked without one, to
// nobody. A decision presenting it must come from the same verified person (`nonceFitsPerson`).
//
// Console reviews RV-5 (spec §5.3 step 5): a nonce also binds the head. `status { key }` on the
// console binds it to the head commit of the item's run while that run is in review (`reviewHeadOf`:
// waiting on `ci` or `review` with a pull request and a head), else to no head. An approve or a
// request-changes must present a nonce bound to the head it names (`nonceFitsHead`), so a nonce shown
// before a push cannot review the new head. Accept, adjust, cancel and answer do not read the head.
//
// Kept in memory, one store per service (keyed by its `Store`): a restart loses every nonce, which
// only makes the owner show the brief again. Nothing here is logged.
import { randomBytes } from 'node:crypto';
import { DECISION_NONCE_TTL_MS, type DoorKind } from '@asf/api';
import type { ServiceContext } from '../context.js';

/**
 * What a nonce is bound to. GH-115 part 3: an item with no draft (a running or parked item) gets
 * a nonce bound to `(key, null, null, door)`. RV-5: `head` is the head commit of the item's run when
 * that run is in review (`reviewHeadOf`), else null.
 */
export interface NonceBinding {
  key: string;
  version: number | null;
  sha256: string | null;
  door: DoorKind;
  head: string | null;
}

/** RV-5: what `reviewHeadOf` reads of a run. */
export interface ReviewRunFacts {
  state: string;
  waitKind: string | null;
  prNumber?: number | null | undefined;
  headSha?: string | null | undefined;
}

/**
 * RV-5: the head a nonce binds for `run`: its `headSha` while the run is in review (waiting on `ci`
 * or `review`, with a pull request and a head), else null (no run, or a run not in review).
 */
export function reviewHeadOf(run: ReviewRunFacts | null | undefined): string | null {
  if (run?.state !== 'waiting' || (run.waitKind !== 'ci' && run.waitKind !== 'review')) return null;
  if (run.prNumber == null || !run.headSha) return null;
  return run.headSha;
}

/**
 * RV-5: whether a nonce bound to `b` may review the commit `head`. Only a nonce bound to that very
 * head: one bound to no head (the run was not in review when it was shown) or to another head (the
 * branch moved since) does not fit.
 */
export function nonceFitsHead(b: Readonly<Pick<NonceBinding, 'head'>>, head: string): boolean {
  return b.head !== null && b.head === head;
}

/**
 * Plan item 15: the verified forge ID of the person whose GitHub token asked `status { key }` for
 * the nonce, or null when the console asked with its own token alone.
 */
export type NoncePerson = number | null;

interface Entry extends NonceBinding {
  person: NoncePerson;
  expiresAt: number;
}

/** At most this many live nonces; the oldest goes first beyond it. */
export const MAX_LIVE_NONCES = 1024;

export interface DecisionNonces {
  /**
   * A new nonce for `b`, valid for `DECISION_NONCE_TTL_MS` from `now`. Plan item 15: bound to
   * `person` too (the verified forge ID that asked for it; absent: nobody).
   */
  issue(b: NonceBinding, now: Date, person?: NoncePerson): string;
  /**
   * Consumes `nonce` and says whether it was live and bound to exactly `b` (its head included). A nonce is gone after
   * this call, whatever the answer: it can never be presented twice.
   */
  consume(nonce: string, b: NonceBinding, now: Date): boolean;
  /**
   * GH-115 part 3: consumes `nonce` like `consume`, and says whether it was live and `fits` its
   * binding (for `cancel` and `answer`, which check the version and hash only when it holds them).
   */
  consumeIf(nonce: string, now: Date, fits: (b: Readonly<NonceBinding>) => boolean): boolean;
  /**
   * Plan item 15: consumes `nonce` like `consumeIf`, and when it was live and `fits` its binding,
   * returns the person it was issued to (`person: null`: nobody). Null otherwise.
   */
  take(nonce: string, now: Date, fits: (b: Readonly<NonceBinding>) => boolean): { person: NoncePerson } | null;
}

/**
 * Plan item 15: whether a nonce issued to `bound` may be presented by the verified forge ID
 * `presenter`. A nonce bound to a person: that person only. A nonce bound to nobody: only while
 * `access.fromGitHub` is off (`rolesOn` false), as before; with it on, a decision needs a nonce that
 * names its person, so another person's view can never be decided on.
 */
export function nonceFitsPerson(bound: NoncePerson, presenter: number, rolesOn: boolean): boolean {
  return bound === null ? !rolesOn : bound === presenter;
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
  function take(
    nonce: string,
    now: Date,
    fits: (b: Readonly<NonceBinding>) => boolean,
  ): { person: NoncePerson } | null {
    const e = live.get(nonce);
    if (e === undefined) return null;
    live.delete(nonce);
    const ok =
      e.expiresAt > now.getTime() &&
      fits({ key: e.key, version: e.version, sha256: e.sha256, door: e.door, head: e.head });
    return ok ? { person: e.person } : null;
  }
  function consumeIf(nonce: string, now: Date, fits: (b: Readonly<NonceBinding>) => boolean): boolean {
    return take(nonce, now, fits) !== null;
  }
  return {
    issue(b, now, person = null) {
      prune(now.getTime());
      const nonce = randomBytes(32).toString('base64url');
      live.set(nonce, {
        key: b.key,
        version: b.version,
        sha256: b.sha256,
        door: b.door,
        head: b.head,
        person,
        expiresAt: now.getTime() + DECISION_NONCE_TTL_MS,
      });
      return nonce;
    },
    consume(nonce, b, now) {
      return consumeIf(
        nonce,
        now,
        (e) =>
          e.key === b.key && e.version === b.version && e.sha256 === b.sha256 && e.door === b.door && e.head === b.head,
      );
    },
    consumeIf,
    take,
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
