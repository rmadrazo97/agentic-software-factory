// The machines read's host command (api `machines.ts`): `limactl list --json`, run with a fixed argv
// and a minimal environment (HOME, PATH), no stdin, a 5 s timeout and a 1 MiB output cap. Nothing
// from a request or a repo reaches it. Its output is one JSON object per line; at most
// `MACHINES_LIMITS.machines` lines are read, a line that does not parse is skipped, and from each
// object only the allow-listed fields are picked (`LimaVm`): no `dir`, ssh key or config file, port,
// hostname, user, provision script or PID is kept. A custom `LIMA_HOME` is not passed on (not
// supported: the list is then the default home's, or empty).
import { spawn } from 'node:child_process';
import { MACHINES_LIMITS, type MachineState } from '@asf/api';

export const LIMACTL_TIMEOUT_MS = 5000;
export const LIMACTL_MAX_BYTES = 1024 * 1024;

/** What one `limactl list --json` line says, allow-listed. Null: absent or malformed. */
export interface LimaVm {
  name: string;
  state: MachineState;
  arch: string | null;
  cpus: number | null;
  memoryBytes: number | null;
  diskBytes: number | null;
  vmType: string | null;
  limaVersion: string | null;
  plain: boolean | null;
  hostMounts: number | null;
  hostLoopback: boolean | null;
  portForwardsBlocked: boolean | null;
}

export type LimaListResult = { ok: true; text: string } | { ok: false; reason: 'no-lima' | 'failed'; code: string };

export interface LimactlOptions {
  /** The binary (default `limactl`, found on PATH); tests point it at a fake. */
  bin?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBytes?: number;
}

/** Runs `limactl list --json` once. Never throws: no binary is `no-lima`; anything else wrong is `failed`. */
export function runLimactlList(o: LimactlOptions = {}): Promise<LimaListResult> {
  const env = o.env ?? process.env;
  const maxBytes = o.maxBytes ?? LIMACTL_MAX_BYTES;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: LimaListResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(o.bin ?? 'limactl', ['list', '--json'], {
        env: { ...(env.HOME ? { HOME: env.HOME } : {}), ...(env.PATH ? { PATH: env.PATH } : {}) },
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
      });
    } catch {
      resolve({ ok: false, reason: 'failed', code: 'spawn' });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ ok: false, reason: 'failed', code: 'timeout' });
    }, o.timeoutMs ?? LIMACTL_TIMEOUT_MS);
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout?.on('data', (b: Buffer) => {
      if (done) return;
      size += b.length;
      if (size > maxBytes) {
        child.kill('SIGKILL');
        finish({ ok: false, reason: 'failed', code: 'too-long' });
        return;
      }
      chunks.push(b);
    });
    child.on('error', (e: NodeJS.ErrnoException) => {
      finish(
        e.code === 'ENOENT'
          ? { ok: false, reason: 'no-lima', code: 'no-limactl' }
          : { ok: false, reason: 'failed', code: 'spawn' },
      );
    });
    child.on('close', (code) => {
      if (code !== 0) finish({ ok: false, reason: 'failed', code: `exit-${code ?? 'signal'}` });
      else finish({ ok: true, text: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MACHINES_LIMITS.text ? v : null;
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

function stateOf(v: unknown): MachineState {
  if (v === 'Running') return 'running';
  if (v === 'Stopped') return 'stopped';
  return 'other';
}

/**
 * A rule that keeps every guest port off this machine: `ignore: true` on guest IP 0.0.0.0 (any
 * address, `guestIPMustBeZero: false`), ports 1-65535, any protocol (ci-local's template rule). Lima
 * applies the first rule that matches, so it blocks forwards only as the first rule: a rule before it
 * (an override's, say) could forward ports it would have ignored.
 */
function ignoresEveryPort(r: unknown): boolean {
  if (!isObject(r) || r.ignore !== true) return false;
  if (r.guestIP !== '0.0.0.0' || r.guestIPMustBeZero !== false) return false;
  const range = r.guestPortRange;
  if (!Array.isArray(range) || range.length !== 2 || range[0] !== 1 || range[1] !== 65535) return false;
  return r.proto === 'any';
}

/** One `limactl list --json` object, allow-listed; null when it has no usable name. */
export function pickLimaVm(o: unknown): LimaVm | null {
  if (!isObject(o)) return null;
  const name = o.name;
  if (typeof name !== 'string' || name.length > MACHINES_LIMITS.id || !NAME.test(name)) return null;
  const config = isObject(o.config) ? o.config : null;
  const plain = config ? bool(config.plain) : null;
  let hostMounts: number | null = null;
  let hostLoopback: boolean | null = null;
  let portForwardsBlocked: boolean | null = null;
  if (config) {
    // Absent or empty: no host folder. Anything else but a list: not reported. Never a path.
    const mounts = config.mounts;
    hostMounts = mounts === undefined ? 0 : Array.isArray(mounts) ? mounts.length : null;
    hostLoopback = isObject(config.networkOpts) ? bool(config.networkOpts.hostLoopback) : null;
    const forwards = config.portForwards;
    if (plain === true) portForwardsBlocked = true;
    else if (Array.isArray(forwards)) portForwardsBlocked = ignoresEveryPort(forwards[0]);
    else if (forwards === undefined) portForwardsBlocked = plain === false ? false : null;
  }
  return {
    name,
    state: stateOf(o.status),
    arch: text(o.arch),
    cpus: count(o.cpus),
    memoryBytes: count(o.memory),
    diskBytes: count(o.disk),
    vmType: text(o.vmType),
    limaVersion: text(o.limaVersion),
    plain,
    hostMounts,
    hostLoopback,
    portForwardsBlocked,
  };
}

/**
 * `limactl list --json` output: one object per line, at most `MACHINES_LIMITS.machines` lines read
 * (blank lines are not counted), a bad line skipped, a repeated name kept once (the first).
 */
export function parseLimaList(out: string): LimaVm[] {
  const vms: LimaVm[] = [];
  const seen = new Set<string>();
  let lines = 0;
  for (const line of out.split('\n')) {
    if (line.trim() === '') continue;
    if (++lines > MACHINES_LIMITS.machines) break;
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const vm = pickLimaVm(o);
    if (!vm || seen.has(vm.name)) continue;
    seen.add(vm.name);
    vms.push(vm);
  }
  return vms;
}
