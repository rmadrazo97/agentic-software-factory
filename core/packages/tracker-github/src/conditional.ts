// Conditional GETs for the tracker door, as the forge adapter's (`forge-github/src/conditional.ts`;
// adapters import seams only, so the few lines are here again). The service reads the same issues,
// comments and events every minute and they seldom change: the last `ETag` goes back in
// `If-None-Match`, and a `304 Not Modified` answer, which GitHub does not count against the App's
// hourly allowance, gives the remembered body again. GitHub decides what changed on every call: a
// remembered body is only ever used on its own 304, so a read is as fresh as a plain one.
import type { Octokit } from '@octokit/rest';
import { statusOf } from './errors.js';

/** Most URLs remembered per kit; the least recently used is dropped first. */
export const CONDITIONAL_CACHE_MAX = 2000;

/** Items asked for per page everywhere in this adapter. */
const PAGE = 100;

/**
 * Whether `res` may be remembered: a 200 with an ETag, but never a full last page. The next item goes
 * to a new page, which only the `Link` header shows, and GitHub does not say that its ETag covers it.
 */
function keeps(res: { status: number; headers: { etag?: string; link?: string }; data: unknown }): boolean {
  if (res.status !== 200 || !res.headers.etag) return false;
  const full = Array.isArray(res.data) && res.data.length >= PAGE;
  return !full || /rel="next"/u.test(res.headers.link ?? '');
}

/** Makes every GET of `kit` conditional. */
export function conditionalReads(kit: Octokit, max = CONDITIONAL_CACHE_MAX): void {
  type Answer = Awaited<ReturnType<Octokit['request']>>;
  const known = new Map<string, Answer>();
  const remember = (url: string, res: Answer): void => {
    known.delete(url);
    known.set(url, res);
    const oldest = known.keys().next().value;
    if (known.size > max && oldest !== undefined) known.delete(oldest);
  };
  kit.hook.wrap('request', async (request, options) => {
    if (options.method !== 'GET') return request(options);
    const { url } = kit.request.endpoint(options);
    const last = known.get(url);
    if (last) options.headers['if-none-match'] = last.headers.etag;
    try {
      const res: Answer = await request(options);
      if (keeps(res)) remember(url, res);
      else known.delete(url);
      return { ...res };
    } catch (e) {
      if (statusOf(e) !== 304 || !last) throw e;
      remember(url, last);
      return { ...last };
    }
  });
}
