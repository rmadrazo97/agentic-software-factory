// Maps Octokit failures to `ForgeError` with fixed text. GitHub's own message, request headers
// and URLs with query strings never reach the error: they can echo tokens or request text.
import type { ForgeErrorCode } from '@asf/seams';
import { ForgeError } from '@asf/seams';

/** The parts of an Octokit `RequestError` this adapter reads (duck-typed: errors cross packages). */
export interface HttpFailure {
  status: number;
  response?: { headers?: Record<string, string | number | undefined>; data?: unknown };
}

/**
 * A body the network cut short. `status` 500, as Octokit gives a network failure, so it reads as one;
 * its text is fixed (the body may be half a token).
 */
export class CutAnswer extends ForgeError {
  readonly status = 500;
  constructor() {
    super('unavailable', 'GitHub: the answer was cut off');
  }
}

export function isHttpFailure(e: unknown): e is HttpFailure {
  return typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number';
}

export function statusOf(e: unknown): number | null {
  return isHttpFailure(e) ? e.status : null;
}

/** GitHub's `message` field, for matching known refusals only. Never put into an error. */
export function githubMessage(e: unknown): string {
  if (!isHttpFailure(e)) return '';
  const data = e.response?.data;
  if (typeof data === 'object' && data !== null && typeof (data as { message?: unknown }).message === 'string') {
    return (data as { message: string }).message;
  }
  return '';
}

export function isRateLimited(e: HttpFailure): boolean {
  if (e.status === 429) return true;
  if (e.status !== 403) return false;
  const h = e.response?.headers ?? {};
  if (String(h['x-ratelimit-remaining'] ?? '') === '0' || h['retry-after'] !== undefined) return true;
  return /rate limit/i.test(githubMessage(e));
}

export function codeFor(e: unknown): ForgeErrorCode {
  if (e instanceof ForgeError) return e.code;
  if (!isHttpFailure(e)) return 'unavailable';
  if (isRateLimited(e)) return 'rate-limited';
  if (e.status === 404) return 'not-found';
  return 'unavailable';
}

/** `what` is fixed text naming the call (for example `GET pull request`). */
export function toForgeError(e: unknown, what: string): ForgeError {
  if (e instanceof ForgeError) return e;
  const code = codeFor(e);
  const status = statusOf(e);
  return new ForgeError(code, `GitHub: ${what} failed${status === null ? '' : ` (HTTP ${status})`}`);
}

/** Runs `fn`, turning any failure into a `ForgeError`. */
export async function call<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toForgeError(e, what);
  }
}
