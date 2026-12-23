// GitHub sign-in: the console's reads name their person, and each one asked GitHub who the token is
// (`GET /user`): an open tab spent some 720 of the person's 5,000 calls an hour. While the console
// door needs a person (`http.ts` `consoleNeedsPerson`), its reads take the answer from here instead:
// - a check that passed is kept `TOKEN_CHECK_CACHE_MS`, counted from when it was asked, so a token
//   revoked on GitHub reads for at most that long after its last check began;
// - a refusal, an outage and a check that took too long are never kept;
// - reads that arrive together with one token share one check;
// - keys are the token's SHA-256: the token is never a key, and nothing here logs.
// Decisions, and every call that changes something, never come here: they ask GitHub each time.
import { createHash } from 'node:crypto';
import type { VerifiedUser } from '@asf/api';

/** How long a token GitHub accepted is trusted for reads (as the MCP door's `MCP_USER_CACHE_MS`). */
export const TOKEN_CHECK_CACHE_MS = 60_000;
/** How long a read waits on GitHub's check of its person's token, on every door; then `unavailable`. */
export const READ_TOKEN_WAIT_MS = 5_000;
/** The most tokens kept; the oldest is dropped (one console serves a few people). */
export const TOKEN_CHECKS_MAX = 100;

export interface TokenChecks {
  /** Who the token names, or `timeout` when GitHub did not say within `waitMs`. Rejects as `check` does. */
  read(token: string, waitMs: number): Promise<VerifiedUser | 'timeout'>;
  /** GitHub has just refused this token: forget that it once passed. */
  forget(token: string): void;
}

/** `p`, or `timeout` when it has not settled within `ms` (its later answer or fault is dropped). */
export async function withinWait<T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  // A rejection after the wait is dropped, never unhandled.
  p.catch(() => {});
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function createTokenChecks(
  check: (token: string) => Promise<VerifiedUser>,
  now: () => number = () => Date.now(),
): TokenChecks {
  const passed = new Map<string, { user: VerifiedUser; at: number }>();
  const asking = new Map<string, Promise<VerifiedUser>>();
  const keyOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

  function keep(key: string, user: VerifiedUser, at: number): void {
    passed.delete(key);
    while (passed.size >= TOKEN_CHECKS_MAX) {
      const oldest = passed.keys().next();
      if (oldest.done) break;
      passed.delete(oldest.value);
    }
    passed.set(key, { user: { login: user.login, id: user.id }, at });
  }

  function ask(key: string, token: string): Promise<VerifiedUser> {
    const at = now();
    const p = (async () => check(token))();
    asking.set(key, p);
    // Kept only while it is still the check being asked: not one given up on, or forgotten since.
    const settled = (user: VerifiedUser | null): void => {
      if (asking.get(key) !== p) return;
      asking.delete(key);
      if (user !== null && Number.isSafeInteger(user.id) && user.id > 0) keep(key, user, at);
    };
    p.then(settled, () => settled(null));
    return p;
  }

  return {
    async read(token, waitMs) {
      const key = keyOf(token);
      const hit = passed.get(key);
      if (hit) {
        const age = now() - hit.at;
        if (age >= 0 && age < TOKEN_CHECK_CACHE_MS) return { ...hit.user };
        passed.delete(key);
      }
      const p = asking.get(key) ?? ask(key, token);
      const user = await withinWait(p, waitMs);
      // A check that hangs is given up on, so the next read asks again.
      if (user === 'timeout' && asking.get(key) === p) asking.delete(key);
      return user;
    },
    forget(token) {
      const key = keyOf(token);
      passed.delete(key);
      asking.delete(key);
    },
  };
}
