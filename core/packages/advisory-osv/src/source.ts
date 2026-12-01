// The watch's advisory half (plan-v0.8-security §3, §4): OSV's API at `api.osv.dev`, the only host
// the watch reaches. It is sent public-registry rows only (review A9; the watch also drops
// `privatePrefixes`), one batch query and then each record by ID. A record is read as data: only
// its ID, aliases, severity, fixed versions, `MAL-` status and publish time cross the seam, each
// shape-checked; summary, details, references and credits are never read. Anything off shape in
// the transport or the batch answer throws `AdvisoryUnavailable` (the watch shows "not checked",
// never "clean"); a single odd field inside a record is dropped (an alias, a fixed version) or read
// as `unknown` (a severity), never trusted.
import {
  ADVISORY_ALIASES_MAX,
  ADVISORY_ID_RE,
  type AdvisoryHit,
  type AdvisorySeverity,
  type AdvisorySource,
  AdvisoryUnavailable,
  type DepRow,
  ECOSYSTEM_NAMES,
  isMaliciousId,
  PACKAGE_TOKEN_RE,
} from '@asf/seams';
import { compareVersions } from './version.js';

/** The one host the watch's advisory source talks to (`dataBoundaries`, the compliance sheet). */
export const OSV_API_HOST = 'api.osv.dev';
const BASE = `https://${OSV_API_HOST}/v1`;
/** OSV's batch limit. */
export const OSV_BATCH_MAX = 1000;
/** Pages one query may take in a batch before the answer is refused *(ours)*. */
export const OSV_PAGES_MAX = 10;
/** Records read per `query` at most; more is refused, not cut *(ours)*. */
export const OSV_RECORDS_MAX = 2000;
/** An answer larger than this is refused *(ours)*. */
export const OSV_ANSWER_MAX_BYTES = 32 * 1024 * 1024;
export const OSV_TIMEOUT_MS = 30_000;
const DETAIL_CONCURRENCY = 8;

/** GitHub's severity words in a GHSA record's `database_specific.severity`. */
const GHSA_SEVERITY: Readonly<Record<string, AdvisorySeverity>> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MODERATE: 'medium',
  MEDIUM: 'medium',
  LOW: 'low',
};

export type OsvFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OsvSourceOptions {
  /** The transport (tests pass a recorded one). Default: the global `fetch`. */
  fetch?: OsvFetch;
  timeoutMs?: number;
}

/** A record's fields the seam may carry. */
interface OsvRecord {
  id: string;
  aliases: string[];
  severity: AdvisorySeverity;
  reviewed: boolean;
  published: Date;
  /** Fixed versions per `ecosystem\0name` the record's `affected` entries name. */
  fixedBy: Map<string, string[]>;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function time(v: unknown): Date | null {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pkgKey(ecosystem: string, name: string): string {
  // PyPI names compare normalised (PEP 503); OSV may store either form.
  const n = ecosystem === 'PyPI' ? name.toLowerCase().replace(/[-_.]+/g, '-') : name;
  return `${ecosystem}\0${n}`;
}

/** The OSV API adapter. */
export function osvSource(o: OsvSourceOptions = {}): AdvisorySource {
  const doFetch: OsvFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = o.timeoutMs ?? OSV_TIMEOUT_MS;

  async function call(path: string, body?: unknown): Promise<unknown> {
    const url = `${BASE}${path}`;
    let res: Response;
    try {
      res = await doFetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AdvisoryUnavailable('osv: unreachable');
    }
    if (res.status !== 200) throw new AdvisoryUnavailable('osv: the answer is not 200');
    let bytes: ArrayBuffer;
    try {
      bytes = await res.arrayBuffer();
    } catch {
      throw new AdvisoryUnavailable('osv: the answer was cut');
    }
    if (bytes.byteLength > OSV_ANSWER_MAX_BYTES) throw new AdvisoryUnavailable('osv: the answer is too large');
    try {
      return JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      throw new AdvisoryUnavailable('osv: the answer is not JSON');
    }
  }

  /** The advisory IDs OSV lists for each row, in row order. */
  async function idsOf(rows: readonly DepRow[]): Promise<string[][]> {
    const out: string[][] = rows.map(() => []);
    for (let start = 0; start < rows.length; start += OSV_BATCH_MAX) {
      let pending = rows.slice(start, start + OSV_BATCH_MAX).map((row, i) => ({ at: start + i, row, token: '' }));
      for (let page = 0; pending.length > 0; page += 1) {
        if (page >= OSV_PAGES_MAX) throw new AdvisoryUnavailable('osv: too many pages');
        const answer = obj(
          await call('/querybatch', {
            queries: pending.map((p) => ({
              package: { name: p.row.name, ecosystem: ECOSYSTEM_NAMES[p.row.ecosystem].osv },
              version: p.row.version,
              ...(p.token ? { page_token: p.token } : {}),
            })),
          }),
        );
        const results = answer?.results;
        if (!Array.isArray(results) || results.length !== pending.length) {
          throw new AdvisoryUnavailable('osv: the batch answer is off shape');
        }
        const next: typeof pending = [];
        results.forEach((r, i) => {
          const p = pending[i] as (typeof pending)[number];
          const result = obj(r);
          if (!result) throw new AdvisoryUnavailable('osv: the batch answer is off shape');
          const vulns = result.vulns ?? [];
          if (!Array.isArray(vulns)) throw new AdvisoryUnavailable('osv: the batch answer is off shape');
          for (const v of vulns) {
            const id = obj(v)?.id;
            // An ID the seam cannot carry: refuse the answer rather than read the row as clean.
            if (typeof id !== 'string' || !ADVISORY_ID_RE.test(id))
              throw new AdvisoryUnavailable('osv: an ID is off shape');
            if (!(out[p.at] as string[]).includes(id)) (out[p.at] as string[]).push(id);
          }
          const token = result.next_page_token;
          if (token !== undefined && token !== '') {
            if (typeof token !== 'string' || token.length > 4096)
              throw new AdvisoryUnavailable('osv: a page token is off shape');
            next.push({ ...p, token });
          }
        });
        pending = next;
      }
    }
    return out;
  }

  async function record(id: string): Promise<OsvRecord> {
    const doc = obj(await call(`/vulns/${encodeURIComponent(id)}`));
    if (!doc || doc.id !== id) throw new AdvisoryUnavailable('osv: a record is off shape');
    const published = time(doc.published) ?? time(doc.modified);
    if (!published) throw new AdvisoryUnavailable('osv: a record has no time');
    const aliases: string[] = [];
    for (const a of Array.isArray(doc.aliases) ? doc.aliases : []) {
      if (typeof a === 'string' && ADVISORY_ID_RE.test(a) && a !== id && !aliases.includes(a)) aliases.push(a);
    }
    const dbs = obj(doc.database_specific);
    const word = typeof dbs?.severity === 'string' ? dbs.severity : '';
    const severity = Object.hasOwn(GHSA_SEVERITY, word) ? (GHSA_SEVERITY[word] as AdvisorySeverity) : 'unknown';
    const reviewed = id.startsWith('GHSA-') && dbs?.github_reviewed === true;
    const fixedBy = new Map<string, string[]>();
    for (const a of Array.isArray(doc.affected) ? doc.affected : []) {
      const affected = obj(a);
      const pkg = obj(affected?.package);
      if (typeof pkg?.ecosystem !== 'string' || typeof pkg.name !== 'string') continue;
      const key = pkgKey(pkg.ecosystem, pkg.name);
      const list = fixedBy.get(key) ?? [];
      for (const range of Array.isArray(affected?.ranges) ? (affected.ranges as unknown[]) : []) {
        const r = obj(range);
        if (r?.type !== 'ECOSYSTEM' && r?.type !== 'SEMVER') continue;
        for (const e of Array.isArray(r.events) ? r.events : []) {
          const fixed = obj(e)?.fixed;
          if (typeof fixed === 'string' && PACKAGE_TOKEN_RE.test(fixed) && !list.includes(fixed)) list.push(fixed);
        }
      }
      fixedBy.set(key, list);
    }
    return { id, aliases, severity, reviewed, published, fixedBy };
  }

  async function records(ids: readonly string[]): Promise<Map<string, OsvRecord>> {
    if (ids.length > OSV_RECORDS_MAX) throw new AdvisoryUnavailable('osv: too many records');
    const out = new Map<string, OsvRecord>();
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < ids.length) {
        const id = ids[next] as string;
        next += 1;
        out.set(id, await record(id));
      }
    };
    await Promise.all(Array.from({ length: Math.min(DETAIL_CONCURRENCY, ids.length) }, worker));
    return out;
  }

  return {
    async query(rows: readonly DepRow[]): Promise<AdvisoryHit[]> {
      if (rows.length === 0) return [];
      for (const r of rows) {
        // Never sent: a private or malformed row, or an ecosystem OSV does not know (fail closed).
        if (
          !r.publicRegistry ||
          ECOSYSTEM_NAMES[r.ecosystem].osv === null ||
          !PACKAGE_TOKEN_RE.test(r.name) ||
          !PACKAGE_TOKEN_RE.test(r.version)
        ) {
          throw new AdvisoryUnavailable('osv: a row that may not be sent was refused');
        }
      }
      const ids = await idsOf(rows);
      const byId = await records([...new Set(ids.flat())].sort());
      const hits: AdvisoryHit[] = [];
      rows.forEach((row, i) => {
        for (const id of ids[i] as string[]) hits.push(hitOf(row, byId.get(id) as OsvRecord));
      });
      return hits;
    },
  };
}

function hitOf(row: DepRow, rec: OsvRecord): AdvisoryHit {
  const malicious = isMaliciousId(rec.id) || rec.aliases.some(isMaliciousId);
  const osvName = ECOSYSTEM_NAMES[row.ecosystem].osv as string;
  const fixed = malicious
    ? []
    : (rec.fixedBy.get(pkgKey(osvName, row.name)) ?? [])
        .filter((v) => (compareVersions(v, row.version) ?? 0) > 0)
        .sort((a, b) => compareVersions(a, b) ?? 0)
        .map((version) => ({ version, reviewed: rec.reviewed }));
  return {
    row: { ...row },
    id: rec.id,
    aliases: rec.aliases.slice(0, ADVISORY_ALIASES_MAX),
    // Call 7: a malicious-package report is `critical`.
    severity: malicious ? 'critical' : rec.severity,
    fixed,
    malicious,
    published: new Date(rec.published.getTime()),
  };
}
