// Test fixtures for the runner in root mode. Only tests import this folder.
//
// `makeThrowawayFixture` creates an account `asf-t<random>` with its home in a temporary folder
// and a private runner configuration; `cleanup` removes both. `makeSystemFixture` uses the
// runner's defaults (the CI `checks` job: `asf-run`, /srv/asf/runs, /opt/asf/harness) and adds only
// test binaries, a skeleton if none exists, and placeholder keep-list files if none exist.
// Neither touches any other account.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, chown, copyFile, lstat, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { ExecReq, ExecRes, Sandbox, SandboxHandle } from '@asf/seams';

const run = promisify(execFile);

export const KEEP_LIST = ['.claude/.credentials.json', '.claude.json'];
/** The binaries the sandbox contract runs, copied into the harness folder so the pin admits them. */
const CONTRACT_BINARIES: Record<string, string> = { '/bin/sh': 'sh', '/bin/bash': 'bash', '/usr/bin/env': 'env' };

export interface RootFixture {
  user: string;
  uid: number;
  gid: number;
  home: string;
  base: string;
  /** The runner configuration file, or null for the runner's defaults. */
  conf: string | null;
  apiPort: number;
  harnessBinary: string;
  /** `/bin/sh` → its copy in the harness folder (see `PinnedArgvSandbox`). */
  pinned: Record<string, string>;
  keepList: string[];
  plantInHome(rel: string): Promise<void>;
  homeHas(rel: string): Promise<boolean>;
  plantLeftoverProcess(): Promise<() => Promise<void>>;
  openHostProbe(): Promise<() => Promise<void>>;
  cleanup(): Promise<void>;
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const addr = s.address();
  await new Promise<void>((r) => s.close(() => r()));
  if (typeof addr !== 'object' || !addr) throw new Error('no port');
  return addr.port;
}

async function exists(p: string): Promise<boolean> {
  return lstat(p).then(
    () => true,
    () => false,
  );
}

async function idsOf(user: string): Promise<{ uid: number; gid: number; home: string }> {
  const { stdout } = await run('getent', ['passwd', user]);
  const [, , uid, gid, , home] = stdout.trim().split(':');
  if (!uid || !gid || !home) throw new Error(`no passwd entry for ${user}`);
  return { uid: Number(uid), gid: Number(gid), home };
}

/** Root-owned copies of the contract's binaries and a fake `claude` that prints a version. */
async function installHarness(dir: string): Promise<{ claude: string; pinned: Record<string, string> }> {
  await mkdir(dir, { recursive: true, mode: 0o755 });
  await chmod(dir, 0o755);
  const claude = join(dir, 'claude');
  await writeFile(claude, '#!/bin/sh\necho "9.9.9 (Claude Code)"\n', { mode: 0o755 });
  const pinned: Record<string, string> = {};
  for (const [src, name] of Object.entries(CONTRACT_BINARIES)) {
    await copyFile(src, join(dir, name));
    await chmod(join(dir, name), 0o755);
    pinned[src] = join(dir, name);
  }
  return { claude, pinned };
}

function hooks(o: { home: string; uid: number; gid: number; apiPort: number }) {
  return {
    async plantInHome(rel: string): Promise<void> {
      const p = join(o.home, rel);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, 'planted\n');
      for (let d = dirname(p); d.startsWith(`${o.home}/`); d = dirname(d)) await chown(d, o.uid, o.gid);
      await chown(p, o.uid, o.gid);
    },
    homeHas: (rel: string) => exists(join(o.home, rel)),
    async plantLeftoverProcess(): Promise<() => Promise<void>> {
      const child = spawn(
        'setpriv',
        [`--reuid=${o.uid}`, `--regid=${o.gid}`, '--clear-groups', '--', 'sleep', '1000'],
        { stdio: 'ignore' },
      );
      const exited = new Promise<void>((r) => child.on('exit', () => r()));
      await new Promise((r) => setTimeout(r, 300));
      return async () => {
        child.kill('SIGKILL');
        await exited;
      };
    },
    async openHostProbe(): Promise<() => Promise<void>> {
      const server = createServer((s) => s.end());
      await new Promise<void>((r) => server.listen(o.apiPort, '127.0.0.1', r));
      return () => new Promise<void>((r) => server.close(() => r()));
    },
  };
}

async function placeKeepList(home: string, uid: number, gid: number): Promise<string[]> {
  const created: string[] = [];
  for (const rel of KEEP_LIST) {
    const p = join(home, rel);
    if (await exists(p)) continue;
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, '{"test-placeholder":true}\n', { mode: 0o600 });
    for (let d = dirname(p); d.startsWith(`${home}/`); d = dirname(d)) await chown(d, uid, gid);
    await chown(p, uid, gid);
    created.push(p);
  }
  return created;
}

/**
 * The runner refuses to run without both link protections (isolation review, finding 4). They are
 * set to 1, the safe value, and left there: fixtures run in parallel, so restoring an older value
 * could pull them from under another fixture.
 */
async function ensureLinkProtection(): Promise<void> {
  for (const s of ['protected_hardlinks', 'protected_symlinks']) {
    await writeFile(`/proc/sys/fs/${s}`, '1\n');
  }
}

/**
 * The runner pins a binary, and reads its skeleton, only when every folder above it is root-owned
 * and writable by root alone (`secure_chain`; a sticky folder may be world-writable). Ubuntu's
 * /opt is 0755, but a GitHub-hosted runner's is 0777, so there the pin refuses every binary under
 * /opt/asf/harness. Takes group and other write off each root-owned, non-sticky folder above
 * `path` that has it; the returned function puts the old modes back.
 */
async function secureAncestors(path: string): Promise<() => Promise<void>> {
  const changed: [string, number][] = [];
  for (let d = dirname(path); ; d = dirname(d)) {
    const s = await stat(d);
    if (s.uid === 0 && (s.mode & 0o022) !== 0 && (s.mode & 0o1000) === 0) {
      changed.push([d, s.mode & 0o7777]);
      await chmod(d, s.mode & 0o7755);
    }
    if (d === dirname(d)) break;
  }
  return async () => {
    for (const [d, mode] of changed.reverse()) await chmod(d, mode).catch(() => {});
  };
}

export async function makeThrowawayFixture(): Promise<RootFixture> {
  await ensureLinkProtection();
  const user = `asf-t${randomBytes(4).toString('hex')}`;
  const root = await mkdtemp(join(tmpdir(), 'asf-runner-root-'));
  await chmod(root, 0o755);
  const home = join(root, 'home', user);
  await mkdir(join(root, 'home'), { mode: 0o755 });
  await run('useradd', [
    '--system',
    '--no-create-home',
    '--home-dir',
    home,
    '--shell',
    '/usr/sbin/nologin',
    '--user-group',
    user,
  ]);
  const { uid, gid } = await idsOf(user);
  await mkdir(home, { mode: 0o700 });
  await chown(home, uid, gid);
  const { claude, pinned } = await installHarness(join(root, 'harness', 'v1'));
  await chmod(join(root, 'harness'), 0o755);
  await mkdir(join(root, 'skel', '.claude'), { recursive: true, mode: 0o755 });
  await writeFile(join(root, 'skel', '.claude', 'settings.json'), '{"permissions":{}}\n');
  await placeKeepList(home, uid, gid);
  const apiPort = await freePort();
  const mcpPort = await freePort();
  const base = join(root, 'runs');
  const conf = join(root, 'runner.conf');
  await writeFile(
    conf,
    [
      `run_user=${user}`,
      `base=${base}`,
      `harness_dir=${join(root, 'harness')}`,
      `skel=${join(root, 'skel')}`,
      `keep=${KEEP_LIST.join(' ')}`,
      `api_port=${apiPort}`,
      `mcp_port=${mcpPort}`,
      '',
    ].join('\n'),
    { mode: 0o644 },
  );
  return {
    user,
    uid,
    gid,
    home,
    base,
    conf,
    apiPort,
    harnessBinary: claude,
    pinned,
    keepList: KEEP_LIST,
    ...hooks({ home, uid, gid, apiPort }),
    async cleanup() {
      await run('pkill', ['-KILL', '-u', String(uid)]).catch(() => {});
      await run('pkill', ['-KILL', '-U', String(uid)]).catch(() => {});
      await new Promise((r) => setTimeout(r, 200));
      await run('find', [
        '/tmp',
        '/var/tmp',
        '/dev/shm',
        '-xdev',
        '-user',
        String(uid),
        '-prune',
        '-exec',
        'rm',
        '-rf',
        '--',
        '{}',
        '+',
      ]).catch(() => {});
      await run('userdel', [user]).catch(() => {});
      await run('groupdel', [user]).catch(() => {});
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** The runner's defaults on this machine (CI `checks` job). `api_port` is the default 7461. */
export async function makeSystemFixture(): Promise<RootFixture> {
  const user = 'asf-run';
  const { uid, gid, home } = await idsOf(user);
  const harnessRoot = '/opt/asf/harness';
  const harnessDir = join(harnessRoot, `asf-test-${randomBytes(4).toString('hex')}`);
  for (const d of ['/opt/asf', harnessRoot]) {
    await mkdir(d, { recursive: true, mode: 0o755 });
    await chmod(d, 0o755);
  }
  const { claude, pinned } = await installHarness(harnessDir);
  const skel = '/usr/local/lib/asf/skel';
  const madeSkel = !(await exists(skel));
  if (madeSkel) {
    await mkdir(join(skel, '.claude'), { recursive: true, mode: 0o755 });
    await writeFile(join(skel, '.claude', 'settings.json'), '{"permissions":{}}\n');
  }
  const restoreModes = [await secureAncestors(harnessDir), await secureAncestors(skel)];
  const placed = await placeKeepList(home, uid, gid);
  const apiPort = 7461;
  return {
    user,
    uid,
    gid,
    home,
    base: '/srv/asf/runs',
    conf: null,
    apiPort,
    harnessBinary: claude,
    pinned,
    keepList: KEEP_LIST,
    ...hooks({ home, uid, gid, apiPort }),
    async cleanup() {
      await rm(harnessDir, { recursive: true, force: true });
      if (madeSkel) await rm(skel, { recursive: true, force: true });
      for (const p of placed) await rm(p, { force: true });
      for (const restore of restoreModes.reverse()) await restore();
    },
  };
}

export async function isRoot(): Promise<boolean> {
  return (
    process.getuid?.() === 0 &&
    (await access('/usr/bin/setpriv', constants.X_OK).then(
      () => true,
      () => false,
    ))
  );
}

/**
 * Runs the sandbox contract against the pinned runner: `argv[0]` of a contract binary is
 * replaced by its root-owned copy in the harness folder (the runner refuses any other binary).
 */
export class PinnedArgvSandbox implements Sandbox {
  readonly adapter: string;
  constructor(
    private readonly inner: Sandbox,
    private readonly pinned: Record<string, string>,
  ) {
    this.adapter = inner.adapter;
  }
  delivers() {
    return this.inner.delivers();
  }
  create(runId: string, stepId: string, opts: Parameters<Sandbox['create']>[2]): Promise<SandboxHandle> {
    return this.inner.create(runId, stepId, opts);
  }
  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    return this.inner.putFiles(h, tar, destRel);
  }
  exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    const [bin, ...rest] = req.argv;
    const mapped = bin !== undefined ? (this.pinned[bin] ?? bin) : bin;
    return this.inner.exec(h, { ...req, argv: mapped === undefined ? [] : [mapped, ...rest] });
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
