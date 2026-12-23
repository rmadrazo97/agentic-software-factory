// Conditional GETs (review M3). The service polls the forge; most answers do not change between
// polls. GitHub answers a request carrying the last `ETag` in `If-None-Match` with `304 Not
// Modified` when nothing changed, and a 304 does not count against the App's rate limit (5,000
// requests an hour per installation). So every polled read here remembers each page's ETag and
// body, sends the ETag next time, and reuses the body on a 304. GitHub decides what changed: a
// cached body is only ever reused on GitHub's own 304, never on a guess.
import type { Kit } from './auth.js';
import { statusOf, toForgeError } from './errors.js';
import { malformed } from './v08.js';

/** Most URLs remembered; the least recently used is dropped first. */
export const CONDITIONAL_CACHE_MAX = 4000;
/** Pages read at most per listing (100 items each): a larger list fails closed. */
export const MAX_PAGES = 1000;
/** Items asked for per page by every listing read here. */
const PAGE = 100;

interface Page {
  etag: string;
  data: unknown;
  next: string | null;
}

/** How one read is sent: a signal that ends it, and its own number of retries. */
export interface ReadRequest {
  signal: AbortSignal;
  retries: number;
}

/** Counts of answered reads, for tests and the operator: `fresh` cost rate limit, `notModified` did not. */
export interface ConditionalStats {
  fresh: number;
  notModified: number;
}

/** The `rel="next"` URL of a `Link` header, or null. */
export function nextLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/u.exec(part);
    if (m) return m[1] as string;
  }
  return null;
}

export class ConditionalCache {
  private readonly pages = new Map<string, Page>();
  readonly stats: ConditionalStats = { fresh: 0, notModified: 0 };

  constructor(private readonly max = CONDITIONAL_CACHE_MAX) {}

  private remember(url: string, page: Page): void {
    this.pages.delete(url);
    this.pages.set(url, page);
    while (this.pages.size > this.max) {
      const oldest = this.pages.keys().next().value;
      if (oldest === undefined) break;
      this.pages.delete(oldest);
    }
  }

  /** One GET of `url`, conditional when its ETag is known. `raw`: rethrow a failure unmapped. */
  private async get(kit: Kit, what: string, url: string, raw = false, request?: ReadRequest): Promise<Page> {
    const cached = this.pages.get(url);
    try {
      const res = await kit.request({
        method: 'GET',
        url,
        headers: cached ? { 'if-none-match': cached.etag } : {},
        ...(request ? { request } : {}),
      });
      this.stats.fresh += 1;
      const etag = typeof res.headers.etag === 'string' ? res.headers.etag : null;
      const page: Page = { etag: etag ?? '', data: res.data, next: nextLink(res.headers.link) };
      // A full last page is never remembered: the next item goes to a new page, which only the `Link`
      // header shows, and GitHub does not say that its ETag covers it.
      const fullLast = page.next === null && Array.isArray(page.data) && page.data.length >= PAGE;
      if (etag && !fullLast) this.remember(url, page);
      else this.pages.delete(url);
      return page;
    } catch (e) {
      if (statusOf(e) === 304 && cached) {
        this.stats.notModified += 1;
        this.remember(url, cached);
        return cached;
      }
      throw raw ? e : toForgeError(e, what);
    }
  }

  /**
   * The items of a page's body. A body that is not the list it should be throws (never a short or an
   * empty list), and is forgotten, so the next read asks for it whole.
   */
  private itemsOf<T>(url: string, what: string, page: Page, items?: (data: unknown) => T[]): T[] {
    try {
      if (items) return items(page.data);
      if (Array.isArray(page.data)) return page.data as T[];
      throw malformed(what);
    } catch (e) {
      this.pages.delete(url);
      throw e;
    }
  }

  /** One resource at an already expanded `url`, conditional. `rawErrors`: rethrow failures unmapped. */
  async oneAt<T>(
    kit: Kit,
    what: string,
    url: string,
    o: { rawErrors?: boolean; request?: ReadRequest } = {},
  ): Promise<T> {
    return (await this.get(kit, what, url, o.rawErrors === true, o.request)).data as T;
  }

  /** One resource (`route` with `params`), conditional. `rawErrors`: rethrow failures unmapped. */
  async one<T>(
    kit: Kit,
    what: string,
    route: string,
    params: Record<string, unknown>,
    o: { rawErrors?: boolean; request?: ReadRequest } = {},
  ): Promise<T> {
    return this.oneAt(kit, what, kit.request.endpoint(route, params).url, o);
  }

  /**
   * Every page of a listing, each conditional. `items` takes a page's body to its items (a plain
   * array by default; check runs wrap theirs) and throws on any other body. `maxPages` stops early (e.g. recent activity only);
   * without it a listing longer than `MAX_PAGES` fails closed.
   */
  async list<T>(
    kit: Kit,
    what: string,
    route: string,
    params: Record<string, unknown>,
    o: { items?: (data: unknown) => T[]; maxPages?: number; rawErrors?: boolean } = {},
  ): Promise<T[]> {
    let url: string | null = kit.request.endpoint(route, params).url;
    const out: T[] = [];
    let n = 0;
    while (url !== null) {
      if (n >= (o.maxPages ?? MAX_PAGES)) {
        if (o.maxPages !== undefined) break;
        throw toForgeError({ status: 500 }, `${what}: more than ${MAX_PAGES} pages`);
      }
      const page = await this.get(kit, what, url, o.rawErrors === true);
      out.push(...this.itemsOf(url, what, page, o.items));
      url = page.next;
      n += 1;
    }
    return out;
  }

  /**
   * Spec SA §4.2: the distinct items of a listing's first `max` rows (`key` names an item; a later
   * duplicate, as when a list shifts between pages, is dropped), each page conditional. The bound
   * is on rows read, kept or not, and on pages: reading stops once `max` rows are in or after
   * `ceil(max / 100)` pages, so with `max` 300 it is at most three requests whatever `items` leaves
   * out and whatever page size the forge answers with. `more` is true when the forge holds more
   * than was read (a `next` page remains) or than `max` (a page went past it).
   */
  async listUpTo<T>(
    kit: Kit,
    what: string,
    route: string,
    params: Record<string, unknown>,
    o: { max: number; key: (item: T) => unknown; items?: (data: unknown) => T[] },
  ): Promise<{ items: T[]; more: boolean }> {
    let url: string | null = kit.request.endpoint(route, params).url;
    const seen = new Set<unknown>();
    const out: T[] = [];
    const pages = Math.max(1, Math.ceil(o.max / PAGE));
    let rows = 0;
    let n = 0;
    while (url !== null && n < pages) {
      const page = await this.get(kit, what, url);
      for (const item of this.itemsOf(url, what, page, o.items)) {
        const k = o.key(item);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(item);
      }
      rows += Array.isArray(page.data) ? page.data.length : 0;
      url = page.next;
      n += 1;
      if (rows >= o.max) break;
    }
    return { items: out.slice(0, o.max), more: out.length > o.max || url !== null };
  }
}
