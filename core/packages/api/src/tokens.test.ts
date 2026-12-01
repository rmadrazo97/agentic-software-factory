import { describe, expect, it } from 'vitest';
import {
  deriveSessionToken,
  generateRunToken,
  hashRunToken,
  SESSION_TOKEN_MAX_MS,
  tokenKind,
  verifySessionToken,
} from './tokens.js';

const apiToken = 'k'.repeat(48);
const now = new Date('2026-11-30T12:00:00Z');

describe('run tokens', () => {
  it('are random, typed and hashed', () => {
    const a = generateRunToken();
    expect(tokenKind(a)).toBe('run');
    expect(a).not.toBe(generateRunToken());
    expect(hashRunToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRunToken(a)).not.toContain(a.slice(5, 15));
  });
});

describe('session tokens', () => {
  const t = deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: new Date(now.getTime() + 3600_000), now });
  it('verify for their item', () => {
    expect(tokenKind(t)).toBe('session');
    expect(verifySessionToken(t, { apiToken, now })).toMatchObject({ ok: true, key: 'ASF-7' });
  });
  it('refuse a wrong key, a tampered item, expiry and length', () => {
    expect(verifySessionToken(t, { apiToken: 'x'.repeat(48), now })).toEqual({ ok: false, reason: 'bad-signature' });
    expect(verifySessionToken(t.replace('ASF-7', 'ASF-8'), { apiToken, now })).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    expect(verifySessionToken(t, { apiToken, now: new Date(now.getTime() + 7200_000) })).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verifySessionToken('nope', { apiToken, now })).toEqual({ ok: false, reason: 'malformed' });
    expect(() =>
      deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: new Date(now.getTime() + 25 * 3600_000), now }),
    ).toThrow();
  });

  it('caps a session token at 8 hours (review m6)', () => {
    expect(SESSION_TOKEN_MAX_MS).toBe(8 * 3600_000);
    expect(() =>
      deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: new Date(now.getTime() + 9 * 3600_000), now }),
    ).toThrow();
    const t = deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: new Date(now.getTime() + 8 * 3600_000), now });
    expect(verifySessionToken(t, { apiToken, now })).toMatchObject({ ok: true });
  });
});
