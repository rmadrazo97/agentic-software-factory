// FakeSandbox: a temp folder per step and a direct child process (plan §4). The executable
// specification of the sandbox seam for tests; it passes `sandboxContract`.
//
// v0.6 (plan-v0.6 §5): it delivers `{vm, package-mirrors}` by default and records each create's
// `opts.proxy` (`createLog`). Like the E2B adapter it adds nothing to an exec's environment (the
// seam's "exactly the given environment"): the service puts the proxy variables in the step's
// environment (`proxyEnvFor`). It is a local process and cannot close the network, so it declares
// `boundary: 'simulated'`: the boundary group of `egressContract` is skipped on it, never passed
// (inv-48).
//
// Like the runner, every exec ends by killing every process it left behind. The fake finds
// them by working directory (any process whose cwd is inside the step folder), through
// `/proc`, so it needs Linux; elsewhere it kills only the child's process group.
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pathSegments } from '@asf/api';
import { SandboxError, SandboxRefused } from '../errors.js';
import { git } from '../git.js';
import { EXEC_STDERR_CAP_BYTES, EXEC_STDOUT_CAP_BYTES, STEP_DIRS } from '../layout.js';
import { readTar, type TarEntry, tarFromEntries } from '../tar.js';
import type {
  Boundary,
  Delivered,
  Egress,
  ExecReq,
  ExecRes,
  ProxySpec,
  Refusal,
  Sandbox,
  SandboxHandle,
} from '../types.js';

const ID_RE = /^[A-Za-z0-9-]+$/;

interface Live {
  handle: SandboxHandle;
  dir: string;
  children: Set<ChildProcess>;
}

export interface FakeSandboxOptions {
  /** Parent folder; a temp folder by default. */
  root?: string;
  delivers?: { isolation: Delivered; egress: Egress };
}

export class FakeSandbox implements Sandbox {
  readonly adapter = 'fake';
  /** v0.6: a local process; the network is not closed (inv-48's boundary group skips). */
  readonly boundary: Boundary = 'simulated';
  private root: string | null;
  private readonly live = new Map<string, Live>();
  private refuseNext: Refusal[] | null = null;
  private readonly delivered: { isolation: Delivered; egress: Egress };
  /** Every exec request, for assertions (argv, env, cwd; never compare stdin to secrets). */
  readonly execLog: { handle: SandboxHandle; req: ExecReq }[] = [];

  constructor(private readonly opts: FakeSandboxOptions = {}) {
    this.root = opts.root ?? null;
    this.delivered = opts.delivers ?? { isolation: 'vm', egress: 'package-mirrors' };
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return { ...this.delivered };
  }

  /** The next `create` throws `SandboxRefused(refusals)` (scripted start-check failures). */
  refuseNextCreate(refusals: Refusal[]): void {
    this.refuseNext = refusals;
  }

  /** The step folder of a handle. */
  pathOf(h: SandboxHandle): string {
    if (!this.root) throw new SandboxError('internal', 'no sandbox created yet');
    return join(this.root, h.runId, h.stepId);
  }

  private async ensureRoot(): Promise<string> {
    if (!this.root) this.root = await realpath(await mkdtemp(join(tmpdir(), 'asf-fake-sandbox-')));
    else await mkdir(this.root, { recursive: true });
    return this.root;
  }

  /** Every `create` call's options, for assertions (inv-47: no create without a live proxy). */
  readonly createLog: { runId: string; stepId: string; proxy: ProxySpec | null }[] = [];

  async create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle> {
    this.createLog.push({ runId, stepId, proxy: opts.proxy ?? null });
    if (this.refuseNext) {
      const r = this.refuseNext;
      this.refuseNext = null;
      throw new SandboxRefused(r);
    }
    if (!ID_RE.test(runId) || !ID_RE.test(stepId)) throw new SandboxError('internal', 'ids must match [A-Za-z0-9-]+');
    const root = await this.ensureRoot();
    const handle: SandboxHandle = { id: randomUUID(), runId, stepId };
    const dir = join(root, runId, stepId);
    await mkdir(join(dir, STEP_DIRS.worktree), { recursive: true });
    await mkdir(join(dir, STEP_DIRS.harness), { recursive: true });
    this.live.set(handle.id, { handle, dir, children: new Set() });
    return handle;
  }

  private get(h: SandboxHandle): Live {
    const l = this.live.get(h.id);
    if (!l) throw new SandboxError('unknown-handle', 'unknown or destroyed sandbox');
    return l;
  }

  private sub(l: Live, rel: string): string {
    const segs = pathSegments(rel);
    if (!segs) throw new SandboxError('bad-tar', 'unsafe relative path');
    return join(l.dir, ...segs);
  }

  async putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    const l = this.get(h);
    const dest = this.sub(l, destRel);
    await mkdir(dest, { recursive: true });
    for (const e of await readTar(tar)) {
      const segs = pathSegments(e.path);
      if (!segs || segs.includes('.git'))
        throw new SandboxError('bad-tar', `refused tar entry ${JSON.stringify(e.path)}`);
      const target = join(dest, ...segs);
      await this.assertNoLinkOnPath(dest, segs.slice(0, -1));
      if (e.type === 'directory') await mkdir(target, { recursive: true });
      else if (e.type === 'file') {
        await mkdir(dirname(target), { recursive: true });
        await rm(target, { force: true });
        await writeFile(target, e.content, { mode: (e.mode ?? 0o644) & 0o777 });
        await chmod(target, (e.mode ?? 0o644) & 0o777);
      } else if (e.type === 'symlink') {
        await mkdir(dirname(target), { recursive: true });
        await rm(target, { force: true });
        await symlink(e.linkTarget, target);
      } else throw new SandboxError('bad-tar', `refused tar entry type ${e.tarType}`);
    }
    if (destRel === STEP_DIRS.worktree) {
      if (!existsSync(join(dest, '.git'))) await git(['init', '-q', '-b', 'main'], { cwd: dest });
      await git(['add', '-A'], { cwd: dest });
      await git(['commit', '-q', '--allow-empty', '--no-verify', '-m', 'base'], { cwd: dest });
    }
  }

  private async assertNoLinkOnPath(base: string, segs: string[]): Promise<void> {
    let p = base;
    for (const s of segs) {
      p = join(p, s);
      const st = await lstat(p).catch(() => null);
      if (st?.isSymbolicLink()) throw new SandboxError('bad-tar', 'tar entry below a symlink');
    }
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    const l = this.get(h);
    this.execLog.push({ handle: h, req });
    const cwd = this.sub(l, req.cwdRel);
    const [cmd, ...args] = req.argv;
    if (!cmd) throw new SandboxError('internal', 'empty argv');
    const child = spawn(cmd, args, { cwd, env: { ...req.env }, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    l.children.add(child);
    const out = new Capped(EXEC_STDOUT_CAP_BYTES);
    const err = new Capped(EXEC_STDERR_CAP_BYTES);
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    child.stdin?.on('error', () => {});
    child.stdin?.end(req.stdin ?? '');
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void this.killAll(l, child);
    }, req.timeoutMs);
    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.on('error', () => resolveExit(127));
      child.on('exit', (code) => resolveExit(code));
    });
    clearTimeout(timer);
    await this.killAll(l, child);
    await new Promise<void>((r) => {
      if (child.stdout?.closed !== false && child.stderr?.closed !== false) r();
      const t = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        r();
      }, 2000);
      child.on('close', () => {
        clearTimeout(t);
        r();
      });
    });
    l.children.delete(child);
    return { exitCode: timedOut ? null : exitCode, stdout: out.text(), stderr: err.text(), timedOut };
  }

  /** Kills the child's group and every process whose cwd is inside the step folder, until none is left. */
  private async killAll(l: Live, child?: ChildProcess): Promise<void> {
    for (const c of child ? [child] : [...l.children]) {
      if (c.pid) {
        try {
          process.kill(-c.pid, 'SIGKILL');
        } catch {
          // group gone
        }
      }
    }
    for (let i = 0; i < 100; i += 1) {
      const pids = await pidsUnder(l.dir);
      if (pids.length === 0) return;
      for (const pid of pids) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // gone
        }
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new SandboxError('internal', 'processes survived kill');
  }

  async getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    const l = this.get(h);
    const dir = this.sub(l, what.srcRel);
    await git(['add', '-A'], { cwd: dir });
    const listed = (await git(['ls-files', '-z'], { cwd: dir })).stdout.split('\0').filter(Boolean);
    const entries: TarEntry[] = [];
    for (const rel of listed) await collect(dir, rel, entries);
    return tarFromEntries(entries);
  }

  async destroy(h: SandboxHandle): Promise<void> {
    const l = this.live.get(h.id);
    if (l) {
      this.live.delete(h.id);
      await this.killAll(l);
      await rm(l.dir, { recursive: true, force: true });
    } else if (this.root) {
      await rm(join(this.root, h.runId, h.stepId), { recursive: true, force: true });
    }
  }

  async list(runId?: string): Promise<SandboxHandle[]> {
    return [...this.live.values()].map((l) => l.handle).filter((h) => runId === undefined || h.runId === runId);
  }

  /** Destroys every handle and removes the root. */
  async cleanup(): Promise<void> {
    for (const l of [...this.live.values()]) await this.destroy(l.handle);
    if (this.root && !this.opts.root) await rm(this.root, { recursive: true, force: true });
  }
}

/** Adds the tar entries for one listed path (a gitlink, i.e. a nested repo, is added whole, `.git` included). */
async function collect(base: string, rel: string, out: TarEntry[]): Promise<void> {
  const abs = join(base, rel);
  const st = await lstat(abs).catch(() => null);
  if (!st) return;
  if (st.isSymbolicLink()) out.push({ path: rel, type: 'symlink', linkTarget: await readlink(abs) });
  else if (st.isFile()) {
    out.push({ path: rel, type: 'file', content: await readFile(abs), mode: st.mode & 0o111 ? 0o755 : 0o644 });
  } else if (st.isDirectory()) {
    out.push({ path: rel, type: 'directory' });
    for (const name of await readdir(abs)) await collect(base, `${rel}/${name}`, out);
  }
}

async function pidsUnder(dir: string): Promise<number[]> {
  let names: string[];
  try {
    names = await readdir('/proc');
  } catch {
    return [];
  }
  const prefix = resolve(dir) + sep;
  const out: number[] = [];
  for (const n of names) {
    if (!/^\d+$/.test(n) || Number(n) === process.pid) continue;
    try {
      const cwd = await readlink(`/proc/${n}/cwd`);
      if (cwd === resolve(dir) || cwd.startsWith(prefix)) out.push(Number(n));
    } catch {
      // gone or not ours
    }
  }
  return out;
}

class Capped {
  private readonly chunks: Buffer[] = [];
  private size = 0;
  constructor(private readonly cap: number) {}
  push(c: Buffer): void {
    if (this.size >= this.cap) return;
    const take = c.subarray(0, this.cap - this.size);
    this.chunks.push(take);
    this.size += take.length;
  }
  text(): string {
    // Cut on a UTF-8 boundary so the byte cap holds after decoding.
    let buf = Buffer.concat(this.chunks);
    let s = buf.toString('utf8');
    while (Buffer.byteLength(s) > this.cap) {
      buf = buf.subarray(0, buf.length - 1);
      s = buf.toString('utf8');
    }
    return s;
  }
}
