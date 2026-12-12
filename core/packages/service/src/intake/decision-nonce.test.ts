// GH-115 part 2: the console door's decision nonces (single use, bound, 10 minutes).
import { DECISION_NONCE_TTL_MS, DecisionNonceSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { createDecisionNonces, decisionNoncesOf } from './decision-nonce.js';

const B = { key: 'GH-7', version: 2, sha256: 'a'.repeat(64), door: 'console' as const };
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
});
