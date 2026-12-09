// Maps Octokit failures to `TrackerError` with fixed text. GitHub's message, headers, URLs and
// any issue text never reach the error: they can echo tokens or untrusted text.
import { TrackerError, type TrackerErrorCode } from '@asf/seams';

interface HttpFailure {
  status: number;
  response?: { headers?: Record<string, string | number | undefined>; data?: unknown };
}

function isHttpFailure(e: unknown): e is HttpFailure {
  return typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number';
}

export function statusOf(e: unknown): number | null {
  return isHttpFailure(e) ? e.status : null;
}

function isRateLimited(e: HttpFailure): boolean {
  if (e.status === 429) return true;
  if (e.status !== 403) return false;
  const h = e.response?.headers ?? {};
  return String(h['x-ratelimit-remaining'] ?? '') === '0' || h['retry-after'] !== undefined;
}

export function codeFor(e: unknown): TrackerErrorCode {
  if (e instanceof TrackerError) return e.code;
  if (!isHttpFailure(e)) return 'unavailable';
  if (isRateLimited(e)) return 'rate-limited';
  // 410: the issue was deleted. 404: no such issue, or no access.
  if (e.status === 404 || e.status === 410) return 'not-found';
  if (e.status === 401) return 'bad-token';
  return 'unavailable';
}

/** Issue #35: a 403 that is not a rate limit: GitHub refused the App (a permission it lacks). */
export function refusedByPermission(e: unknown): boolean {
  return statusOf(e) === 403 && codeFor(e) !== 'rate-limited';
}

/** `what` is fixed text naming the call (for example `GET issue`). */
export function toTrackerError(e: unknown, what: string): TrackerError {
  if (e instanceof TrackerError) return e;
  const status = statusOf(e);
  return new TrackerError(codeFor(e), `GitHub: ${what} failed${status === null ? '' : ` (HTTP ${status})`}`);
}

/** Runs `fn`, turning any failure into a `TrackerError`. */
export async function call<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toTrackerError(e, what);
  }
}

export function malformed(what: string): TrackerError {
  return new TrackerError('unavailable', `GitHub: malformed ${what}`);
}
