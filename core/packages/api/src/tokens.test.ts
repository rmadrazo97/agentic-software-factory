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

describe('takeover session tokens (v0.2 close-out, review M1)', () => {
  const run = '0f1e2d3c-4b5a-4968-8776-655443322110';
  const exp = new Date(now.getTime() + 3600_000);
  const t = deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: exp, now, takeoverRunId: run });

  it('verify for their item and name the run they took over', () => {
    expect(tokenKind(t)).toBe('session');
    expect(t).toContain(`.t-${run}.`);
    expect(verifySessionToken(t, { apiToken, now })).toMatchObject({ ok: true, key: 'ASF-7', takeoverRunId: run });
  });

  it('a plain token carries no run', () => {
    const plain = deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: exp, now });
    expect(verifySessionToken(plain, { apiToken, now })).toMatchObject({ ok: true, takeoverRunId: null });
  });

  it('cannot be forged from a plain token, re-bound to another run, or stripped of its run', () => {
    const plain = deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: exp, now });
    const [head, mac] = [plain.slice(0, plain.lastIndexOf('.')), plain.slice(plain.lastIndexOf('.') + 1)];
    // A plain token's MAC under a run suffix: another label, so it fails.
    expect(verifySessionToken(`${head}.t-${run}.${mac}`, { apiToken, now })).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    const other = '11111111-2222-4333-8444-555555555555';
    expect(verifySessionToken(t.replace(run, other), { apiToken, now })).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    expect(verifySessionToken(t.replace(`.t-${run}`, ''), { apiToken, now })).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
  });

  it('refuses a run id that is not a lower-case UUID', () => {
    expect(() =>
      deriveSessionToken({ apiToken, key: 'ASF-7', expiresAt: exp, now, takeoverRunId: run.toUpperCase() }),
    ).toThrow();
    expect(verifySessionToken(t.replace(run, run.toUpperCase()), { apiToken, now })).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });
});
