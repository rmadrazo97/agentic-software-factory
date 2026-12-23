// GitHub sign-in: the 60 s memory of accepted tokens the console's reads use.
import type { VerifiedUser } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { createTokenChecks, TOKEN_CHECK_CACHE_MS, TOKEN_CHECKS_MAX } from './token-checks.js';

const ALICE = { login: 'alice', id: 77 };
const BOB = { login: 'bob', id: 88 };
const bad = () => Object.assign(new Error('bad'), { code: 'bad-token' });

function harness(answer: (token: string, nth: number) => Promise<VerifiedUser>) {
  const asked: string[] = [];
  let now = 1_000_000;
  const checks = createTokenChecks(
    (t) => {
      asked.push(t);
      return answer(t, asked.length);
    },
    () => now,
  );
  return { checks, asked, advance: (ms: number) => (now += ms) };
}

describe('createTokenChecks', () => {
  it('an accepted token is asked about once in 60 s, then again', async () => {
    const h = harness(async () => ALICE);
    expect(await h.checks.read('t', 50)).toEqual(ALICE);
    h.advance(TOKEN_CHECK_CACHE_MS - 1);
    expect(await h.checks.read('t', 50)).toEqual(ALICE);
    expect(h.asked).toHaveLength(1);
    h.advance(1);
    await h.checks.read('t', 50);
    expect(h.asked).toHaveLength(2);
  });

  it('the 60 s count from when the check was asked, not from its answer', async () => {
    let answer: (u: VerifiedUser) => void = () => {};
    const h = harness((_t, nth) => (nth === 1 ? new Promise((r) => (answer = r)) : Promise.reject(bad())));
    const first = h.checks.read('t', 5_000);
    h.advance(4_000);
    answer(ALICE);
    await first;
    h.advance(TOKEN_CHECK_CACHE_MS - 4_000);
    await expect(h.checks.read('t', 50)).rejects.toMatchObject({ code: 'bad-token' });
  });

  it('one token’s answer is never another’s', async () => {
    const h = harness(async (t) => (t === 'a' ? ALICE : BOB));
    expect(await h.checks.read('a', 50)).toEqual(ALICE);
    expect(await h.checks.read('b', 50)).toEqual(BOB);
    expect(await h.checks.read('a', 50)).toEqual(ALICE);
    expect(h.asked).toEqual(['a', 'b']);
  });

  it('a refusal, an outage and an answer that names nobody are never kept', async () => {
    for (const fail of [
      () => Promise.reject(bad()),
      () => Promise.reject(new Error('down')),
      async () => ({ login: 'x', id: 0 }),
    ]) {
      const h = harness((_t, nth) => (nth === 1 ? fail() : Promise.resolve(ALICE)));
      await h.checks.read('t', 50).catch(() => {});
      expect(await h.checks.read('t', 50)).toEqual(ALICE);
      expect(h.asked).toHaveLength(2);
    }
  });

  it('reads that arrive together share one check', async () => {
    const h = harness(async () => ALICE);
    expect(await Promise.all([1, 2, 3].map(() => h.checks.read('t', 50)))).toEqual([ALICE, ALICE, ALICE]);
    expect(h.asked).toHaveLength(1);
  });

  it('a check that hangs times out, is not waited on again, and its late answer is dropped', async () => {
    let late: (u: VerifiedUser) => void = () => {};
    const h = harness((_t, nth) => (nth === 1 ? new Promise((r) => (late = r)) : Promise.reject(bad())));
    expect(await h.checks.read('t', 20)).toBe('timeout');
    late(ALICE);
    await expect(h.checks.read('t', 20)).rejects.toMatchObject({ code: 'bad-token' });
  });

  it('a forgotten token is asked about again, a check already under way included', async () => {
    let first: (u: VerifiedUser) => void = () => {};
    const h = harness((_t, nth) => (nth === 1 ? new Promise((r) => (first = r)) : Promise.reject(bad())));
    const running = h.checks.read('t', 50);
    h.checks.forget('t');
    first(ALICE);
    await running;
    await expect(h.checks.read('t', 50)).rejects.toMatchObject({ code: 'bad-token' });
  });

  it('it keeps a bounded number of tokens, the oldest dropped first', async () => {
    const h = harness(async () => ALICE);
    for (let i = 0; i <= TOKEN_CHECKS_MAX; i += 1) await h.checks.read(`t${i}`, 50);
    await h.checks.read('t1', 50);
    expect(h.asked).toHaveLength(TOKEN_CHECKS_MAX + 1);
    await h.checks.read('t0', 50);
    expect(h.asked).toHaveLength(TOKEN_CHECKS_MAX + 2);
  });
});
