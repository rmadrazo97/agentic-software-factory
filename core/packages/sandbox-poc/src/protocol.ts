// The wire protocol with `vm/asf-runner` (plan §3): verbs and IDs, the exec header, the status
// line, exit codes and refusals. The runner enforces every rule again; these checks only keep a
// malformed request from leaving the host.
import { createHash } from 'node:crypto';
import { type ExecReq, type Refusal, SANDBOX_CREATE_RULES, type SandboxHandle } from '@asf/seams';

/** Runner exit codes (see the header of `vm/asf-runner`). */
export const RUNNER_EXIT = {
  ok: 0,
  failure: 1,
  usage: 2,
  refused: 3,
  notFound: 4,
  binary: 5,
  kill: 6,
  config: 7,
  /** `ssh` itself failed (connection, authentication, forward). */
  ssh: 255,
} as const;

export const EXEC_MAGIC = 'ASF-EXEC-1';
export const STATUS_TAG = 'ASF-RUNNER-STATUS';
/** The runner's own grace after TERM (`timeout -k 5`). */
export const KILL_AFTER_SECONDS = 5;
export const MAX_EXEC_SECONDS = 999_999;
const MAX_ARGV = 256;
const MAX_ENV = 256;

/** Stricter than the seam's `[A-Za-z0-9-]+`: no leading dash, so no ID can read as an option. */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/;
const SEG_RE = /^[A-Za-z0-9._-]+$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isRunnerId(id: string): boolean {
  return ID_RE.test(id);
}

/** A relative path of plain segments (`[A-Za-z0-9._-]`, no `.` or `..`), as the runner accepts. */
export function isRunnerRelPath(rel: string): boolean {
  if (rel.length === 0 || rel.length > 512) return false;
  return rel.split('/').every((s) => SEG_RE.test(s) && s !== '.' && s !== '..');
}

/** The handle of a step: its ID is derived from run and step, so `list` can rebuild it. */
export function handleOf(runId: string, stepId: string): SandboxHandle {
  const id = createHash('sha256').update(`${runId}\n${stepId}`).digest('hex').slice(0, 32);
  return { id, runId, stepId };
}

/** Throws unless `s` is a valid header field (no NUL). */
function field(s: string, what: string): string {
  if (s.includes('\0')) throw new TypeError(`${what} holds a NUL byte`);
  return s;
}

/**
 * The exec header: NUL-terminated `ASF-EXEC-1, cwd, argc, argv..., envc, NAME=VALUE...`. The
 * child's stdin follows it on the same stream. Throws `TypeError` on a request the runner would
 * refuse.
 */
export function encodeExecHeader(req: Pick<ExecReq, 'argv' | 'env' | 'cwdRel'>): Buffer {
  if (!isRunnerRelPath(req.cwdRel)) throw new TypeError('cwdRel must be a plain relative path');
  const [bin] = req.argv;
  if (bin === undefined || req.argv.length > MAX_ARGV) throw new TypeError('argv must hold 1 to 256 words');
  if (!bin.startsWith('/') || bin.includes('=')) throw new TypeError('argv[0] must be an absolute path');
  const env = Object.entries(req.env);
  if (env.length > MAX_ENV) throw new TypeError('too many environment variables');
  const words = [EXEC_MAGIC, req.cwdRel, String(req.argv.length)];
  for (const a of req.argv) words.push(field(a, 'argv'));
  words.push(String(env.length));
  for (const [k, v] of env) {
    if (!ENV_NAME_RE.test(k)) throw new TypeError(`bad environment variable name ${JSON.stringify(k)}`);
    words.push(`${k}=${field(v, 'environment value')}`);
  }
  return Buffer.from(`${words.join('\0')}\0`, 'utf8');
}

/** Whole seconds for the in-VM `timeout`: at least 1, rounded up. */
export function execSeconds(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new TypeError('timeoutMs must be positive');
  const s = Math.ceil(timeoutMs / 1000);
  if (s > MAX_EXEC_SECONDS) throw new TypeError('timeoutMs is too long');
  return s;
}

export interface RunnerStatus {
  /** The child's exit status as `timeout` reports it (128+n when a signal ended it). */
  code: number;
  timedOut: boolean;
  /** Bytes of the status line at the end of stderr, the newline the runner adds before it included. */
  bytes: number;
}

const STATUS_RE = new RegExp(`\\n${STATUS_TAG} (\\d{1,3}) ([01])\\n$`);

/**
 * The status line the runner writes as the last line of stderr, once every run-user process is
 * gone (so a child cannot write after it). `tail` is the end of stderr.
 */
export function parseStatus(tail: Buffer): RunnerStatus | null {
  const m = STATUS_RE.exec(tail.toString('latin1'));
  if (!m || m[1] === undefined || m[2] === undefined) return null;
  const code = Number(m[1]);
  if (code > 255) return null;
  return { code, timedOut: m[2] === '1', bytes: m[0].length };
}

/** The seam's exit code: null when a signal or the timeout ended the child. */
export function seamExitCode(s: RunnerStatus): number | null {
  return s.timedOut || s.code > 128 ? null : s.code;
}

const REFUSAL_MESSAGES: Record<string, string> = {
  [SANDBOX_CREATE_RULES.leftoverProcess]: 'a run-user process was left over; it has been ended',
  [SANDBOX_CREATE_RULES.hostReachable]: 'the run user can open a connection to the host',
  [SANDBOX_CREATE_RULES.hostMount]: 'a host folder is mounted in the VM',
  [SANDBOX_CREATE_RULES.scheduledJob]: 'the run user has a cron table, an at job or a linger flag',
  // Runner rules the seam has no constant for yet (isolation review, findings 7 and 9).
  'stray-file': 'a run-user file outside its home and step folders could not be removed',
  'stray-ipc': 'a run-user SysV IPC object could not be removed',
  'host-data': 'the run user can read host data (VM tool data or a proxy credential)',
};

/** `refused <rule>` lines of a refused `create`. Unknown rules stay refusals (fail closed). */
export function parseRefusals(stdout: string): Refusal[] {
  const out: Refusal[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^refused ([a-z][a-z-]{0,63})$/.exec(line.trim());
    if (!m || m[1] === undefined) continue;
    out.push({ rule: m[1], message: REFUSAL_MESSAGES[m[1]] ?? 'refused by the runner' });
  }
  if (out.length === 0) out.push({ rule: 'runner-refused', message: 'refused by the runner' });
  return out;
}

/** `<run> <step>` lines of `list`. */
export function parseList(stdout: string): SandboxHandle[] {
  const out: SandboxHandle[] = [];
  for (const line of stdout.split('\n')) {
    const [run, step, extra] = line.trim().split(' ');
    if (run && step && extra === undefined && isRunnerId(run) && isRunnerId(step)) out.push(handleOf(run, step));
  }
  return out;
}

/** The runner's fixed reason (`asf-runner: <reason>`) from stderr, for error messages. */
export function runnerReason(stderr: string): string | null {
  for (const line of stderr.split('\n')) {
    const m = /^asf-runner: ([A-Za-z0-9 ,.<>[\]*_-]{1,200})$/.exec(line);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * The machines screen: what the runner's read-only `stats` verb printed, each value null when the
 * line is absent or does not parse. `os` is the guest's `PRETTY_NAME`; the rest are whole numbers.
 */
export interface VmStats {
  os: string | null;
  memTotalBytes: number | null;
  memAvailableBytes: number | null;
  diskTotalBytes: number | null;
  diskUsedBytes: number | null;
  uptimeSeconds: number | null;
}

const STATS_OS = /^[A-Za-z0-9][A-Za-z0-9 ._()/+,:-]{0,99}$/;
const STATS_NUM = /^[0-9]{1,16}$/;
const STATS_KEYS = {
  mem_total_bytes: 'memTotalBytes',
  mem_available_bytes: 'memAvailableBytes',
  disk_total_bytes: 'diskTotalBytes',
  disk_used_bytes: 'diskUsedBytes',
  uptime_seconds: 'uptimeSeconds',
} as const;

/** Parses the `stats` verb's `key=value` lines; an unknown key, a bad value or a repeat is ignored. */
export function parseStats(stdout: string): VmStats {
  const out: VmStats = {
    os: null,
    memTotalBytes: null,
    memAvailableBytes: null,
    diskTotalBytes: null,
    diskUsedBytes: null,
    uptimeSeconds: null,
  };
  for (const line of stdout.split('\n').slice(0, 32)) {
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    if (key === 'os') {
      if (out.os === null && STATS_OS.test(value)) out.os = value;
      continue;
    }
    if (!Object.hasOwn(STATS_KEYS, key) || !STATS_NUM.test(value)) continue;
    const field = STATS_KEYS[key as keyof typeof STATS_KEYS];
    const n = Number(value);
    if (out[field] === null && Number.isSafeInteger(n)) out[field] = n;
  }
  return out;
}
