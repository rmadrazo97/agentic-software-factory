// The watch's extraction half (plan-v0.8-security §3; spike DW-1 failed): OSV-Scanner, pinned by
// version and digest, run by a `ScannerExec` (VS-6 wires it to a sandbox with no model and no
// credential) on the lockfiles `Forge.lockfiles` named. Its JSON is parsed as data: every field is
// type- and shape-checked, its vulnerability fields are never read (the advisory half asks OSV for
// the public rows only, review A9), and a row whose name, version or ecosystem fails is rejected and
// counted, never returned.
//
// The repo's paths never reach the scanner: each file is written as `/scan/in/<n>/<table name>`,
// where `<table name>` is the `LOCKFILE_TABLE` key the path ends in (review A11). The scanner runs
// with no egress at all: it extracts and queries nothing (the security design: "the service, never
// a sandbox, gains api.osv.dev"), so the plan's "egress to api.osv.dev only" is met by the narrower
// "none".
import {
  type AdvisoryEcosystem,
  AdvisoryUnavailable,
  type DependencyScanner,
  type DepRow,
  type DepScan,
  ECOSYSTEM_NAMES,
  LOCKFILE_TABLE,
  type LockfileName,
  type LockfileText,
  PACKAGE_TOKEN_RE,
} from '@asf/seams';
import { type PublicRowTest, publicRowsOf } from './registry.js';

/**
 * The pinned scanner *(ours)*: OSV-Scanner's release image. The digest is the deployment's (VS-6
 * reads it from the release's image list); the adapter refuses to run without one.
 */
export const OSV_SCANNER_PIN = { image: 'ghcr.io/google/osv-scanner', version: 'v2.2.2' } as const;
export const SCANNER_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
/** Where the job's files are written in the sandbox. */
export const SCAN_ROOT = '/scan/in';
/** Lockfiles one scan takes at most; the rest are "not watched" *(ours)*. */
export const SCAN_FILES_MAX = 64;
/** A lockfile larger than this is not parsed ("not watched") *(ours)*. */
export const LOCKFILE_MAX_BYTES = 32 * 1024 * 1024;
/** Scanner output larger than this is refused (`AdvisoryUnavailable`) *(ours)*. */
export const SCANNER_OUTPUT_MAX_BYTES = 64 * 1024 * 1024;
export const SCAN_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * OSV-Scanner's exit codes that still carry a full JSON report: 0 (nothing found), 1 (findings) and
 * 128 (no package found). Anything else is a failed run.
 */
export const SCANNER_OK_EXIT_CODES: readonly number[] = [0, 1, 128];

/** One scanner run, as the sandbox is asked for it. Built from constants and indices only. */
export interface ScannerJob {
  /** `<image>:<version>@<digest>`. */
  image: string;
  argv: readonly string[];
  /** Written before the run, at these absolute paths. */
  files: readonly { path: string; bytes: Buffer }[];
  /** Hosts the run may reach: none. */
  allowHosts: readonly string[];
  timeoutMs: number;
}

/** Runs a `ScannerJob` in a sandbox with no model, no credential and `allowHosts`; throws on failure. */
export interface ScannerExec {
  run(job: ScannerJob): Promise<{ exitCode: number; stdout: Buffer }>;
}

export interface OsvScannerOptions {
  exec: ScannerExec;
  /** The pinned image's digest (`sha256:<64 hex>`). */
  digest: string;
}

/** The argv for a job's files: JSON on stdout, every package, no network feature, no resolution. */
export function scannerArgv(paths: readonly string[]): string[] {
  return [
    'scan',
    'source',
    '--format=json',
    '--all-packages',
    '--offline-vulnerabilities',
    '--no-resolve',
    ...paths.flatMap((p) => ['--lockfile', p]),
  ];
}

interface Input {
  file: LockfileText;
  name: LockfileName;
  path: string;
  isPublic: PublicRowTest;
}

function tableName(f: LockfileText): LockfileName | null {
  const base = f.path.slice(f.path.lastIndexOf('/') + 1);
  if (!Object.hasOwn(LOCKFILE_TABLE, base)) return null;
  return LOCKFILE_TABLE[base as LockfileName] === f.ecosystem ? (base as LockfileName) : null;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const SOURCE_RE = /^\/scan\/in\/([0-9]{1,3})\/([A-Za-z.-]{1,32})$/;

/** The OSV-Scanner adapter. Throws `AdvisoryUnavailable` when the run fails or its report is off shape. */
export function osvScanner(o: OsvScannerOptions): DependencyScanner {
  if (!SCANNER_DIGEST_RE.test(o.digest)) throw new TypeError('osv-scanner: a sha256 digest pin is required');
  const image = `${OSV_SCANNER_PIN.image}:${OSV_SCANNER_PIN.version}@${o.digest}`;
  return {
    async scan(files: readonly LockfileText[]): Promise<DepScan> {
      const out: DepScan = { rows: [], rejected: 0, unparsed: [] };
      const inputs: Input[] = [];
      for (const f of files) {
        const name = tableName(f);
        if (name === null || inputs.length >= SCAN_FILES_MAX || f.text.length > LOCKFILE_MAX_BYTES) {
          out.unparsed.push(f.path);
          continue;
        }
        const path = `${SCAN_ROOT}/${inputs.length}/${name}`;
        inputs.push({ file: f, name, path, isPublic: publicRowsOf(f.ecosystem, name, f.text.toString('utf8')) });
      }
      if (inputs.length === 0) return out;

      let res: { exitCode: number; stdout: Buffer };
      try {
        res = await o.exec.run({
          image,
          argv: scannerArgv(inputs.map((i) => i.path)),
          files: inputs.map((i) => ({ path: i.path, bytes: i.file.text })),
          allowHosts: [],
          timeoutMs: SCAN_TIMEOUT_MS,
        });
      } catch {
        throw new AdvisoryUnavailable('osv-scanner: the run failed');
      }
      if (!SCANNER_OK_EXIT_CODES.includes(res.exitCode)) throw new AdvisoryUnavailable('osv-scanner: exit code');
      if (res.stdout.length > SCANNER_OUTPUT_MAX_BYTES) throw new AdvisoryUnavailable('osv-scanner: output too large');
      const perFile = parseReport(res.stdout, inputs);

      const seen = new Map<string, DepRow>();
      inputs.forEach((input, n) => {
        const pkgs = perFile.get(n);
        if (pkgs === undefined) {
          out.unparsed.push(input.file.path);
          return;
        }
        for (const p of pkgs) {
          const row = rowOf(input, p);
          if (row === null) {
            out.rejected += 1;
            continue;
          }
          const key = `${row.ecosystem}\0${row.name}\0${row.version}`;
          const had = seen.get(key);
          // One row per package version; it is public only if every lockfile resolves it publicly.
          if (had) had.publicRegistry &&= row.publicRegistry;
          else {
            seen.set(key, row);
            out.rows.push(row);
          }
        }
      });
      return out;
    },
  };
}

/** The packages of each input (by index) the report names. Off shape: `AdvisoryUnavailable`. */
function parseReport(stdout: Buffer, inputs: readonly Input[]): Map<number, unknown[]> {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout.toString('utf8'));
  } catch {
    throw new AdvisoryUnavailable('osv-scanner: the report is not JSON');
  }
  const root = obj(doc);
  if (!root) throw new AdvisoryUnavailable('osv-scanner: the report is off shape');
  const results = root.results ?? [];
  if (!Array.isArray(results)) throw new AdvisoryUnavailable('osv-scanner: the report is off shape');
  const perFile = new Map<number, unknown[]>();
  for (const r of results) {
    const result = obj(r);
    const source = obj(result?.source);
    const path = typeof source?.path === 'string' ? source.path : null;
    const m = path === null ? null : SOURCE_RE.exec(path);
    const n = m ? Number(m[1]) : -1;
    // A source the job never wrote: the report is not about our files (fail closed).
    if (!m || n >= inputs.length || (inputs[n] as Input).name !== m[2]) {
      throw new AdvisoryUnavailable('osv-scanner: the report names a file it was not given');
    }
    const pkgs = result?.packages ?? [];
    if (!Array.isArray(pkgs)) throw new AdvisoryUnavailable('osv-scanner: the report is off shape');
    perFile.set(n, [...(perFile.get(n) ?? []), ...pkgs]);
  }
  return perFile;
}

/** One reported package as a row of `input`, or null (rejected). Vulnerability fields are ignored. */
function rowOf(input: Input, raw: unknown): DepRow | null {
  const p = obj(obj(raw)?.package);
  if (!p) return null;
  const { name, version, ecosystem } = p;
  if (typeof name !== 'string' || typeof version !== 'string' || typeof ecosystem !== 'string') return null;
  if (!PACKAGE_TOKEN_RE.test(name) || !PACKAGE_TOKEN_RE.test(version)) return null;
  const eco: AdvisoryEcosystem = input.file.ecosystem;
  // The ecosystem is the table's; the report must agree with it (no row moves between ecosystems).
  if (ECOSYSTEM_NAMES[eco].osv === null || ecosystem !== ECOSYSTEM_NAMES[eco].osv) return null;
  return { ecosystem: eco, name, version, publicRegistry: input.isPublic(name, version) };
}
