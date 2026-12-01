// v0.8 agentic defence (plan-v0.8-security §3 "DW-1 failed", §5 VS-4/VS-6): where OSV-Scanner runs.
// One `ScannerJob` is one sandbox lifetime with no model, no credential and no egress: a run proxy
// with a closed plan (nothing reachable: no mirror, tunnel, seat listener, model or door rule, no
// secret), then `create` from the pinned image, the lockfiles beside the worktree folder, the
// scanner, then `destroy` and `stop`. The scanner reads the files under a fixed relative folder;
// its report names them by that folder, which this exec maps back to the job's absolute paths
// (`/scan/in/<n>/<name>`, as `osvScanner` wrote them), so the adapter parses exactly its own
// paths. Its output is data (the adapter parses it); nothing of it is logged.
import { randomUUID } from 'node:crypto';
import type { ProxyHandle, Proxy as ProxySeam, Sandbox, SandboxHandle } from '@asf/seams';
import { tarFromEntries } from '@asf/seams';

/** The pinned binary inside the scanner image (`OSV_SCANNER_PIN`). */
export const SCANNER_BINARY = 'osv-scanner';
/** Where the job's files go, relative to the step folder; the scanner runs from there. */
export const SCANNER_DIR = 'scan';
const SOURCE_PATH_RE = /^\/scan\/in\/([0-9]{1,3})\/([A-Za-z.-]{1,32})$/;
const DB_PATH_RE = /^\/scan\/db\/osv-scanner\/([A-Za-z0-9.]{1,32})\/all\.zip$/;
const LOCAL_DB_ARG = '--local-db-path=/scan/db';
const REPORTED_RE = /(?:^|\/)in\/([0-9]{1,3})\/([A-Za-z.-]{1,32})$/;

export interface ScannerExecJob {
  image: string;
  argv: readonly string[];
  files: readonly { path: string; bytes: Buffer }[];
  /** Defence-fix §5: the offline databases (`/scan/db/osv-scanner/<ecosystem>/all.zip`). */
  databases?: readonly { path: string; bytes: Buffer }[];
  allowHosts: readonly string[];
  timeoutMs: number;
}

/** A report's path back to the job's own form (`/scan/in/<n>/<name>`); any other string unchanged. */
export function mapReportedPath(v: string): string {
  const m = REPORTED_RE.exec(v);
  return m ? `/scan/in/${m[1]}/${m[2]}` : v;
}

function remap(v: unknown): unknown {
  if (typeof v === 'string') return mapReportedPath(v);
  if (Array.isArray(v)) return v.map(remap);
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = remap(x);
    return out;
  }
  return v;
}

/** The `ScannerExec` over the service's sandbox and run proxy (`@asf/advisory-osv`'s port). */
export function sandboxScannerExec(d: { sandbox: () => Sandbox; proxy: () => Pick<ProxySeam, 'start' | 'stop'> }): {
  run(job: ScannerExecJob): Promise<{ exitCode: number; stdout: Buffer }>;
} {
  return {
    async run(job) {
      // No host, ever (the adapter asks for none; anything else is refused before a sandbox exists).
      if (job.allowHosts.length > 0) throw new Error('the scanner gets no egress');
      const rel: string[] = [];
      const entries = job.files.map((f) => {
        const m = SOURCE_PATH_RE.exec(f.path);
        if (!m) throw new Error('a scanner file outside /scan/in');
        const path = `in/${m[1]}/${m[2]}`;
        rel.push(path);
        return { path, type: 'file' as const, content: f.bytes, mode: 0o644 };
      });
      // The offline databases go beside the lockfiles, under the same relative folder.
      const dbEntries = (job.databases ?? []).map((f) => {
        const m = DB_PATH_RE.exec(f.path);
        if (!m) throw new Error('a scanner database outside /scan/db');
        return { path: `db/osv-scanner/${m[1]}/all.zip`, type: 'file' as const, content: f.bytes, mode: 0o644 };
      });
      const argv = job.argv.map((a) =>
        SOURCE_PATH_RE.test(a)
          ? `in/${a.split('/').slice(3).join('/')}`
          : a === LOCAL_DB_ARG
            ? '--local-db-path=db'
            : a,
      );
      const runId = `depwatch-${randomUUID()}`;
      const stepId = randomUUID();
      const sandbox = d.sandbox();
      const proxy = d.proxy();
      let p: ProxyHandle | null = null;
      let h: SandboxHandle | null = null;
      try {
        const started = await proxy.start(
          { runId, sandbox: { mirrors: [], tunnels: [], open: false, inject: [] }, seat: null },
          {},
        );
        p = started;
        h = await sandbox.create(runId, stepId, { image: job.image, proxy: started.sandbox });
        await sandbox.putFiles(h, tarFromEntries([...entries, ...dbEntries]), SCANNER_DIR);
        const res = await sandbox.exec(h, {
          argv: [SCANNER_BINARY, ...argv],
          env: {},
          cwdRel: SCANNER_DIR,
          timeoutMs: job.timeoutMs,
        });
        if (res.timedOut || res.exitCode === null) throw new Error('the scanner did not finish');
        let stdout: Buffer;
        try {
          stdout = Buffer.from(JSON.stringify(remap(JSON.parse(res.stdout))), 'utf8');
        } catch {
          stdout = Buffer.from(res.stdout, 'utf8');
        }
        return { exitCode: res.exitCode, stdout };
      } finally {
        if (h) await sandbox.destroy(h).catch(() => undefined);
        if (p) await proxy.stop(p).catch(() => undefined);
      }
    },
  };
}
