// Test code only. A kernel-enforced stand-in for the two microVM boundary properties the seat
// box relies on, so the boundary probes can run (and fail for real) in CI without a microVM:
//
//   1. its one destination is the sandbox listener's port: each exec runs in a fresh network
//      namespace (only loopback), where a relay on 127.0.0.1:<sandbox port> leads to the host's
//      sandbox listener through a unix socket; nothing else, the seat listener included, exists;
//   2. the seat box's files are absent: a fresh mount namespace mounts an empty tmpfs over each
//      hidden folder, a fresh PID namespace with its own /proc hides every host process, and the
//      command runs with no capability (it cannot unmount, mount or enter a namespace).
//
// It is not a sandbox: a root process without capabilities still owns root's files, and raw
// devices are not hidden. It is enough for the probes the suite runs (connect, cat, find, env,
// symlinks); the real boundary is the microVM, tested with `boundary: 'real'` in wave D.
// Linux, root, `unshare`, `mount`, `setpriv`, `mkfifo` and python3 (to bring loopback up) only;
// `namespacesUsable()` says whether this machine has them.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { Delivered, Egress, ExecReq, ExecRes, ProxySpec, Sandbox, SandboxHandle } from '@asf/seams';

const RELAY_SOURCE = `import { connect, createServer } from 'node:net';
const [sock, port] = process.argv.slice(2);
const srv = createServer((c) => {
  const u = connect(sock);
  c.pipe(u);
  u.pipe(c);
  u.on('error', () => c.destroy());
  c.on('error', () => u.destroy());
});
srv.listen(Number(port), '127.0.0.1', () => process.stdout.write('ready\\n'));
`;

// Runs as root in the new namespaces, then drops every capability and execs the command.
// Positional: node relay sock port python nHidden hidden... argv...
const NS_SCRIPT = `set -e
orig=$PATH
PATH=/usr/sbin:/usr/bin:/sbin:/bin
node=$1 relay=$2 sock=$3 port=$4 py=$5 n=$6
shift 6
i=0
while [ "$i" -lt "$n" ]; do mount -t tmpfs -o size=16k,mode=0755 tmpfs "$1"; shift; i=$((i + 1)); done
"$py" -I -c 'import fcntl, socket, struct; fcntl.ioctl(socket.socket(), 0x8914, struct.pack("16sH", b"lo", 0x41))'
d=$(mktemp -d)
mkfifo "$d/ready"
"$node" "$relay" "$sock" "$port" >"$d/ready" &
read -r _ <"$d/ready"
rm -rf "$d"
sp=$(command -v setpriv)
PATH=$orig
exec "$sp" --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs -- "$@"
`;

function which(cmd: string): string | null {
  const r = spawnSync('/bin/sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  const p = r.stdout.trim();
  return r.status === 0 && p.startsWith('/') ? p : null;
}

/** The tools the stand-in needs, or why it cannot run here. */
export function namespacesUsable(): { ok: true; python: string; unshare: string } | { ok: false; why: string } {
  if (process.platform !== 'linux') return { ok: false, why: 'not Linux' };
  if (process.getuid?.() !== 0) return { ok: false, why: 'not root' };
  for (const c of ['unshare', 'mount', 'setpriv', 'mkfifo']) if (!which(c)) return { ok: false, why: `no ${c}` };
  const python = which('python3');
  if (!python) return { ok: false, why: 'no python3' };
  const unshare = which('unshare') as string;
  const probe = spawnSync(unshare, ['--net', '--mount', '--pid', '--fork', '--mount-proc', '--', '/bin/true']);
  if (probe.status !== 0) return { ok: false, why: 'unshare refused' };
  return { ok: true, python, unshare };
}

export interface NamespacedSandboxOptions {
  /** Host folders the command must not see (the seat box's root). */
  hide: string[];
  /** The host's sandbox listener: the one destination, reachable inside on 127.0.0.1:<port>. */
  sandboxListener: { host: string; port: number };
  python: string;
  unshare: string;
}

/** Wraps a local sandbox (FakeSandbox) so each exec runs behind the stand-in boundary. */
export class NamespacedSandbox implements Sandbox {
  readonly adapter: string;
  private readonly dir: string;
  private readonly relayPath: string;
  private readonly sockPath: string;
  private bridge: Server | null = null;

  constructor(
    private readonly inner: Sandbox,
    private readonly opts: NamespacedSandboxOptions,
  ) {
    this.adapter = `ns-${inner.adapter}`;
    this.dir = mkdtempSync(join(tmpdir(), 'asf-ns-'));
    this.relayPath = join(this.dir, 'relay.mjs');
    this.sockPath = join(this.dir, 'listener.sock');
    writeFileSync(this.relayPath, RELAY_SOURCE);
  }

  /** The unix-socket bridge to the sandbox listener (host side). */
  async start(): Promise<void> {
    const { host, port } = this.opts.sandboxListener;
    this.bridge = createServer((c) => {
      const u = createConnection({ host, port });
      c.pipe(u);
      u.pipe(c);
      u.on('error', () => c.destroy());
      c.on('error', () => u.destroy());
    });
    await new Promise<void>((r) => this.bridge?.listen(this.sockPath, r));
  }

  async stop(): Promise<void> {
    const b = this.bridge;
    this.bridge = null;
    if (b) await new Promise<void>((r) => b.close(() => r()));
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return this.inner.delivers();
  }

  create(runId: string, stepId: string, opts: { image?: string; size?: string; proxy?: ProxySpec }) {
    return this.inner.create(runId, stepId, opts);
  }

  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    return this.inner.putFiles(h, tar, destRel);
  }

  exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    const o = this.opts;
    const argv = [
      o.unshare,
      '--net',
      '--mount',
      '--pid',
      '--fork',
      '--mount-proc',
      '--kill-child',
      '--',
      '/bin/sh',
      '-c',
      NS_SCRIPT,
      'ns',
      process.execPath,
      this.relayPath,
      this.sockPath,
      String(o.sandboxListener.port),
      o.python,
      String(o.hide.length),
      ...o.hide,
      ...req.argv,
    ];
    return this.inner.exec(h, { ...req, argv });
  }

  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    return this.inner.getFiles(h, what);
  }

  destroy(h: SandboxHandle): Promise<void> {
    return this.inner.destroy(h);
  }

  list(runId?: string): Promise<SandboxHandle[]> {
    return this.inner.list(runId);
  }
}
