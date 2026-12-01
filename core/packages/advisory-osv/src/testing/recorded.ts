// Test only: the recorded fixtures (`fixtures/`) behind a `ScannerExec` and an `OsvFetch`, so the
// adapters run end to end with no OSV-Scanner binary and no network. The scanner side answers a job
// as OSV-Scanner v2 would (`results[].source.path` is the job's own path), keyed by the bytes of
// each file it was given; the OSV side answers `POST /v1/querybatch` from a recorded index and
// `GET /v1/vulns/<id>` from recorded records, and records every URL it was asked for.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ScannerExec, ScannerJob } from '../scanner.js';
import type { OsvFetch } from '../source.js';

const DIR = fileURLToPath(new URL('./fixtures/', import.meta.url));

/** A recorded lockfile's bytes. */
export function lockfile(name: string): Buffer {
  return readFileSync(`${DIR}lockfiles/${name}`);
}

const SCANNED = JSON.parse(readFileSync(`${DIR}scanner/recorded.json`, 'utf8')) as Record<
  string,
  { packages: unknown[] }
>;

export interface RecordedScanner extends ScannerExec {
  readonly jobs: ScannerJob[];
  /** Answers the next run with this exit code and stdout instead. */
  override?: { exitCode: number; stdout: Buffer };
  down: boolean;
}

/**
 * `byBytes`: which recorded report fragment answers a file, by the file's exact bytes (the recorded
 * lockfile of the same name by default). A file with no fragment is left out of the report, as
 * OSV-Scanner leaves out a file it cannot parse.
 */
export function recordedScanner(extra: Record<string, Buffer> = {}): RecordedScanner {
  const byBytes = new Map<string, string>();
  for (const name of readdirSync(`${DIR}lockfiles`)) byBytes.set(lockfile(name).toString('base64'), name);
  for (const [name, bytes] of Object.entries(extra)) byBytes.set(bytes.toString('base64'), name);
  const s: RecordedScanner = {
    jobs: [],
    down: false,
    async run(job) {
      s.jobs.push(job);
      if (s.down) throw new Error('sandbox unavailable');
      if (s.override) return s.override;
      const results = [];
      for (const f of job.files) {
        const name = byBytes.get(f.bytes.toString('base64'));
        const fragment = name === undefined ? undefined : SCANNED[name];
        if (fragment) results.push({ source: { path: f.path, type: 'lockfile' }, packages: fragment.packages });
      }
      const report = { results, experimental_config: { licenses: { summary: false, allowlist: null } } };
      return { exitCode: results.length ? 1 : 128, stdout: Buffer.from(JSON.stringify(report)) };
    },
  };
  return s;
}

const INDEX = JSON.parse(readFileSync(`${DIR}osv/querybatch.json`, 'utf8')) as Record<string, unknown[]>;

export interface RecordedOsv {
  fetch: OsvFetch;
  /** Every URL asked for, in order. */
  readonly urls: string[];
  /** Every batch query body sent. */
  readonly sent: unknown[];
  down: boolean;
  /** Paths (`/v1/…`) answered with this status instead. */
  readonly fail: Map<string, number>;
}

function pipName(n: string): string {
  return n.toLowerCase().replace(/[-_.]+/g, '-');
}

export function recordedOsv(): RecordedOsv {
  const r: RecordedOsv = {
    urls: [],
    sent: [],
    down: false,
    fail: new Map(),
    async fetch(url, init) {
      r.urls.push(url);
      if (r.down) throw new TypeError('fetch failed');
      const u = new URL(url);
      const status = r.fail.get(u.pathname);
      if (status !== undefined) return new Response('{}', { status });
      if (u.pathname === '/v1/querybatch' && init.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          queries: { package: { name: string; ecosystem: string }; version: string }[];
        };
        r.sent.push(body);
        const results = body.queries.map((q) => {
          const name = q.package.ecosystem === 'PyPI' ? pipName(q.package.name) : q.package.name;
          const vulns = INDEX[`${q.package.ecosystem}/${name}@${q.version}`];
          return vulns ? { vulns } : {};
        });
        return Response.json({ results });
      }
      const m = /^\/v1\/vulns\/(.+)$/.exec(u.pathname);
      if (m && init.method === 'GET') {
        try {
          return new Response(readFileSync(`${DIR}osv/vulns/${decodeURIComponent(m[1] as string)}.json`), {
            status: 200,
          });
        } catch {
          return Response.json({ code: 5, message: 'Bug not found.' }, { status: 404 });
        }
      }
      return new Response('not found', { status: 404 });
    },
  };
  return r;
}
