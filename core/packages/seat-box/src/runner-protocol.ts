// The wire protocol with `vm/asf-seat-runner` (plan §3.4): verbs, the exec header, the status
// line, exit codes. The runner enforces every rule again; these checks only keep a malformed
// request from leaving the service.

/** Runner exit codes (see the header of `vm/asf-seat-runner`). */
export const SEAT_RUNNER_EXIT = {
  ok: 0,
  failure: 1,
  usage: 2,
  refused: 3,
  notFound: 4,
  binary: 5,
  kill: 6,
  config: 7,
  busy: 8,
  /** `ssh` itself failed (connection, authentication, forward). */
  ssh: 255,
} as const;

export const SEAT_EXEC_MAGIC = 'ASF-SEAT-EXEC-1';
export const STATUS_TAG = 'ASF-RUNNER-STATUS';
/** The runner's own grace after TERM (`timeout -k 5`). */
export const KILL_AFTER_SECONDS = 5;
const MAX_EXEC_SECONDS = 999_999;
const MAX_ARGV = 256;
const MAX_ENV = 256;
/** As the runner: at most 16 harness files of at most 1 MiB each. */
export const MAX_HARNESS_FILES = 16;
export const MAX_HARNESS_FILE_BYTES = 1024 * 1024;

/** No leading dash, so no ID can read as an option. */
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

function field(s: string, what: string): string {
  if (s.includes('\0')) throw new TypeError(`${what} holds a NUL byte`);
  return s;
}

export interface SeatExecRequest {
  argv: readonly string[];
  env: Readonly<Record<string, string>>;
  files: readonly { pathRel: string; content: string; mode: number }[];
}

/**
 * The exec header: NUL-terminated `ASF-SEAT-EXEC-1, argc, argv..., envc, NAME=VALUE..., filec,
 * (path, mode, content)...`. The child's stdin follows it on the same stream. Throws `TypeError`
 * on a request the runner would refuse.
 */
export function encodeSeatExecHeader(req: SeatExecRequest): Buffer {
  const [bin] = req.argv;
  if (bin === undefined || req.argv.length > MAX_ARGV) throw new TypeError('argv must hold 1 to 256 words');
  if (!bin.startsWith('/') || bin.includes('=')) throw new TypeError('argv[0] must be an absolute path');
  const env = Object.entries(req.env);
  if (env.length > MAX_ENV) throw new TypeError('too many environment variables');
  if (req.files.length > MAX_HARNESS_FILES) throw new TypeError('too many harness files');
  const words = [SEAT_EXEC_MAGIC, String(req.argv.length)];
  for (const a of req.argv) words.push(field(a, 'argv'));
  words.push(String(env.length));
  for (const [k, v] of env) {
    if (!ENV_NAME_RE.test(k)) throw new TypeError(`bad environment variable name ${JSON.stringify(k)}`);
    words.push(`${k}=${field(v, 'environment value')}`);
  }
  words.push(String(req.files.length));
  for (const f of req.files) {
    if (!isRunnerRelPath(f.pathRel)) throw new TypeError('harness file path must be a plain relative path');
    // No setuid, setgid or sticky bit; the run user always reads its own file.
    if (!Number.isInteger(f.mode) || f.mode < 0 || f.mode > 0o777 || (f.mode & 0o400) === 0) {
      throw new TypeError('bad harness file mode');
    }
    if (Buffer.byteLength(f.content, 'utf8') > MAX_HARNESS_FILE_BYTES) throw new TypeError('harness file too large');
    words.push(f.pathRel, f.mode.toString(8).padStart(3, '0'), field(f.content, 'harness file'));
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

/** The status line the runner writes last on stderr, once every run-user process is gone. */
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

/** `refused <rule>` lines of a refused `start`. Unknown rules stay refusals (fail closed). */
export function parseRefusalRules(stdout: string): string[] {
  const out: string[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^refused ([a-z][a-z-]{0,63})$/.exec(line.trim());
    if (m?.[1]) out.push(m[1]);
  }
  return out.length > 0 ? out : ['runner-refused'];
}

/** `<run> <step>` lines of `list`. */
export function parseList(stdout: string): { runId: string; stepId: string }[] {
  const out: { runId: string; stepId: string }[] = [];
  for (const line of stdout.split('\n')) {
    const [runId, stepId, extra] = line.trim().split(' ');
    if (runId && stepId && extra === undefined && isRunnerId(runId) && isRunnerId(stepId)) out.push({ runId, stepId });
  }
  return out;
}

/** The runner's fixed reason (`asf-seat-runner: <reason>`) from stderr, for error messages. */
export function runnerReason(stderr: string): string | null {
  for (const line of stderr.split('\n')) {
    const m = /^asf-seat-runner: ([A-Za-z0-9 ,.<>[\]*_-]{1,200})$/.exec(line);
    if (m?.[1]) return m[1];
  }
  return null;
}
