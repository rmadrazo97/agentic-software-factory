// GH-115 part 2: the console door's decision nonces (single use, bound, 10 minutes).
// Console reviews RV-5: a nonce also binds the head of a run in review.
import { DECISION_NONCE_TTL_MS, DecisionNonceSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  createDecisionNonces,
  decisionNoncesOf,
  nonceFitsHead,
  nonceFitsPerson,
  reviewHeadOf,
} from './decision-nonce.js';

const B = { key: 'GH-7', version: 2, sha256: 'a'.repeat(64), door: 'console' as const, head: null };
const T0 = new Date('2026-12-12T09:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);

describe('decision nonces', () => {
  it('a nonce is random, base64url, and accepted once for its binding', () => {
    const n = createDecisionNonces();
    const a = n.issue(B, T0);
    expect(DecisionNonceSchema.safeParse(a).success).toBe(true);
    expect(n.issue(B, T0)).not.toBe(a);
    expect(n.consume(a, B, later(1000))).toBe(true);
    expect(n.consume(a, B, later(2000))).toBe(false);
  });

  it('valid for 10 minutes, not a moment longer', () => {
    const n = createDecisionNonces();
    const a = n.issue(B, T0);
    const b = n.issue(B, T0);
    expect(n.consume(a, B, later(DECISION_NONCE_TTL_MS - 1))).toBe(true);
    expect(n.consume(b, B, later(DECISION_NONCE_TTL_MS))).toBe(false);
  });

  it('bound to key, version, sha256 and door; a mismatch consumes it too', () => {
    const n = createDecisionNonces();
    for (const other of [
      { ...B, key: 'GH-8' },
      { ...B, version: 3 },
      { ...B, sha256: 'b'.repeat(64) },
      { ...B, door: 'cli' as const },
    ]) {
      const a = n.issue(B, T0);
      expect(n.consume(a, other, T0)).toBe(false);
      expect(n.consume(a, B, T0)).toBe(false);
    }
  });

  it('an unknown nonce is refused', () => {
    expect(createDecisionNonces().consume('x'.repeat(43), B, T0)).toBe(false);
  });

  it('keeps at most its limit, dropping the oldest', () => {
    const n = createDecisionNonces(2);
    const a = n.issue(B, T0);
    const b = n.issue(B, T0);
    const c = n.issue(B, T0);
    expect(n.consume(a, B, T0)).toBe(false);
    expect(n.consume(b, B, T0)).toBe(true);
    expect(n.consume(c, B, T0)).toBe(true);
  });

  it('one store per service store, shared by status and accept', () => {
    const store = {};
    const other = {};
    expect(decisionNoncesOf({ store } as never)).toBe(decisionNoncesOf({ store } as never));
    expect(decisionNoncesOf({ store } as never)).not.toBe(decisionNoncesOf({ store: other } as never));
  });
  it('GH-115 part 3: an item with no draft gets a nonce bound to (key, null, null, door)', () => {
    const n = createDecisionNonces();
    const none = { key: B.key, version: null, sha256: null, door: 'console' as const, head: null };
    const a = n.issue(none, T0);
    expect(n.consume(a, B, T0)).toBe(false);
    const b = n.issue(none, T0);
    expect(n.consume(b, none, T0)).toBe(true);
  });

  it('GH-115 part 3: consumeIf consumes the nonce whatever the predicate says, and only while live', () => {
    const n = createDecisionNonces();
    const seen: unknown[] = [];
    const a = n.issue(B, T0);
    expect(
      n.consumeIf(a, T0, (b) => {
        seen.push(b);
        return false;
      }),
    ).toBe(false);
    expect(seen).toEqual([B]);
    expect(n.consumeIf(a, T0, () => true)).toBe(false);
    const c = n.issue(B, T0);
    expect(n.consumeIf(c, later(DECISION_NONCE_TTL_MS), () => true)).toBe(false);
    const d = n.issue(B, T0);
    expect(n.consumeIf(d, T0, (b) => b.key === B.key && b.door === B.door)).toBe(true);
  });

  it('GitHub sign-in plan item 15: take hands back the person a live, fitting nonce was issued to, once', () => {
    const n = createDecisionNonces();
    const a = n.issue(B, T0, 5005);
    expect(n.take(a, T0, () => true)).toEqual({ person: 5005 });
    expect(n.take(a, T0, () => true)).toBeNull();
    // Issued without a person: bound to nobody.
    expect(n.take(n.issue(B, T0), T0, () => true)).toEqual({ person: null });
    // Not fitting or expired: null, and gone.
    const b = n.issue(B, T0, 5005);
    expect(n.take(b, T0, () => false)).toBeNull();
    expect(n.take(b, T0, () => true)).toBeNull();
    expect(n.take(n.issue(B, T0, 5005), later(DECISION_NONCE_TTL_MS), () => true)).toBeNull();
    // The person is not part of the plan binding a caller's predicate sees.
    const seen: unknown[] = [];
    n.take(n.issue(B, T0, 5005), T0, (x) => {
      seen.push(x);
      return true;
    });
    expect(seen).toEqual([B]);
  });

  it('GitHub sign-in plan item 15: nonceFitsPerson', () => {
    // Bound to a person: that person only, whatever the switch.
    for (const on of [false, true]) {
      expect(nonceFitsPerson(1001, 1001, on)).toBe(true);
      expect(nonceFitsPerson(1001, 5005, on)).toBe(false);
    }
    // Bound to nobody: only while access.fromGitHub is off.
    expect(nonceFitsPerson(null, 1001, false)).toBe(true);
    expect(nonceFitsPerson(null, 1001, true)).toBe(false);
  });

  it('RV-5: the head is part of the binding; a nonce for another head, or for none, is spent and refused', () => {
    const n = createDecisionNonces();
    const H1 = 'c'.repeat(40);
    const H2 = 'd'.repeat(40);
    const onH1 = { key: B.key, version: null, sha256: null, door: 'console' as const, head: H1 };
    for (const other of [
      { ...onH1, head: H2 },
      { ...onH1, head: null },
    ]) {
      const a = n.issue(onH1, T0, 5005);
      expect(n.consume(a, other, T0)).toBe(false);
      expect(n.consume(a, onH1, T0)).toBe(false);
    }
    const b = n.issue(onH1, T0, 5005);
    expect(n.consume(b, onH1, T0)).toBe(true);
    // A nonce bound to no head does not fit a binding that names one.
    const c = n.issue({ ...onH1, head: null }, T0);
    expect(n.consume(c, onH1, T0)).toBe(false);
    // The predicate sees the head; the person stays out of it.
    const seen: unknown[] = [];
    const d = n.issue(onH1, T0, 5005);
    expect(
      n.take(d, T0, (x) => {
        seen.push(x);
        return nonceFitsHead(x, H1);
      }),
    ).toEqual({ person: 5005 });
    expect(seen).toEqual([onH1]);
    // Another head, through take: spent, and refused for the right head after.
    const e = n.issue(onH1, T0, 5005);
    expect(n.take(e, T0, (x) => nonceFitsHead(x, H2))).toBeNull();
    expect(n.take(e, T0, (x) => nonceFitsHead(x, H1))).toBeNull();
    // Used twice: the second is refused.
    const f = n.issue(onH1, T0, 5005);
    expect(n.take(f, T0, (x) => nonceFitsHead(x, H1))).toEqual({ person: 5005 });
    expect(n.take(f, T0, (x) => nonceFitsHead(x, H1))).toBeNull();
  });

  it('RV-5: nonceFitsHead fits only the very head it was bound to', () => {
    const H = 'e'.repeat(40);
    expect(nonceFitsHead({ head: H }, H)).toBe(true);
    expect(nonceFitsHead({ head: H }, 'f'.repeat(40))).toBe(false);
    expect(nonceFitsHead({ head: null }, H)).toBe(false);
    expect(nonceFitsHead({ head: null }, '')).toBe(false);
  });

  it('RV-5: reviewHeadOf is the head of a run waiting on ci or review with a pull request', () => {
    const H = 'a1'.repeat(20);
    const inReview = { state: 'waiting', waitKind: 'review', prNumber: 12, headSha: H };
    expect(reviewHeadOf(inReview)).toBe(H);
    expect(reviewHeadOf({ ...inReview, waitKind: 'ci' })).toBe(H);
    // Not in review: no head.
    expect(reviewHeadOf(null)).toBeNull();
    expect(reviewHeadOf(undefined)).toBeNull();
    for (const waitKind of ['answer', 'accept', 'level', 'blocked', null]) {
      expect(reviewHeadOf({ ...inReview, waitKind })).toBeNull();
    }
    for (const state of ['queued', 'running', 'done', 'failed', 'cancelled']) {
      expect(reviewHeadOf({ ...inReview, state })).toBeNull();
    }
    expect(reviewHeadOf({ ...inReview, prNumber: null })).toBeNull();
    expect(reviewHeadOf({ ...inReview, headSha: null })).toBeNull();
    expect(reviewHeadOf({ ...inReview, headSha: '' })).toBeNull();
  });
});
