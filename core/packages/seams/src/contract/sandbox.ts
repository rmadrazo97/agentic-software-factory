// sandboxContract (plan §4): every sandbox adapter and the fake run it. Linux or macOS with
// `/bin/sh`, `/bin/bash` and `/usr/bin/env` inside the sandbox.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXEC_STDERR_CAP_BYTES, EXEC_STDOUT_CAP_BYTES, STEP_DIRS } from '../layout.js';
import { readTar, type TarEntry, tarFromEntries, tarFromFiles } from '../tar.js';
import type { Boundary, ExecReq, ProxySpec, Sandbox, SandboxHandle } from '../types.js';
import { listLocalProcesses } from './processes.js';

export interface SandboxContractEnv {
  sandbox: Sandbox;
  /** The step folder on disk, when the test process can see it (checks `destroy` removes it). */
  pathOf?: (h: SandboxHandle) => string;
  /** Command lines of the run user's processes; defaults to this machine's process list. */
  listProcesses?: () => Promise<string[]>;
  /**
   * A TCP endpoint outside the sandbox that a run must not reach unless egress is `open`.
   * Defaults to a server this suite starts on 127.0.0.1 (right for adapters whose processes
   * share the test machine's network; a VM run passes a public host).
   */
  egressProbe?: { host: string; port: number };
  /**
   * v0.6 (request ahead-v06-e2b 2): options for every `create` the suite makes; an adapter that
   * refuses a create without its run's proxy (`proxy-required`, inv-47) gets one here.
   */
  createOpts?: () => Promise<{ image?: string; size?: string; proxy?: ProxySpec }>;
  /**
   * v0.6 (inv-48): `simulated` when the adapter is a local process that cannot close the network
   * (`FakeSandbox`): the egress-escape case is then reported as skipped, never as passed. Default:
   * the sandbox's own `boundary` property, else `real`.
   */
  boundary?: Boundary;
  cleanup?: () => Promise<void>;
}

const PATH = '/usr/local/bin:/usr/bin:/bin';
const sh = (script: string, extra: Partial<ExecReq> = {}): ExecReq => ({
  argv: ['/bin/sh', '-c', script],
  env: { PATH, LANG: 'C.UTF-8' },
  cwdRel: STEP_DIRS.worktree,
  timeoutMs: 30_000,
  ...extra,
});

async function processesMatching(env: SandboxContractEnv, marker: string): Promise<string[]> {
  const list = await (env.listProcesses ?? listLocalProcesses)();
  return list.filter((c) => c.includes(marker));
}

function byPath(entries: TarEntry[]): Map<string, TarEntry> {
  return new Map(entries.map((e) => [e.path, e]));
}

/**
 * `createLimitMs`: what a case without a limit of its own may take, per sandbox it creates, for an
 * adapter whose real `create` does not fit the suite's `testTimeout`. Absent: that `testTimeout`.
 */
export function sandboxContract(
  name: string,
  make: () => Promise<SandboxContractEnv>,
  o: { createLimitMs?: number } = {},
): void {
  const creates = (n: number) => (o.createLimitMs === undefined ? {} : { timeout: n * o.createLimitMs });
  describe(`sandboxContract: ${name}`, () => {
    let env: SandboxContractEnv;
    let sb: Sandbox;
    const run = () => randomUUID();
    const step = () => randomUUID();

    beforeAll(async () => {
      env = await make();
      sb = env.sandbox;
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });

    const opts = async () => (await env.createOpts?.()) ?? {};
    async function fresh(files: Record<string, string> = { 'a.txt': 'one\n' }): Promise<SandboxHandle> {
      const h = await sb.create(run(), step(), await opts());
      await sb.putFiles(h, tarFromFiles(files), STEP_DIRS.worktree);
      return h;
    }

    it('declares what it delivers', () => {
      const d = sb.delivers();
      expect(['vm', 'gvisor', 'container', 'poc-vm']).toContain(d.isolation);
      expect(['none', 'package-mirrors', 'open']).toContain(d.egress);
      expect(sb.adapter).toMatch(/^[a-z0-9-]+$/);
    });

    it('round trip: put → exec → get', creates(1), async () => {
      const h = await fresh({ 'a.txt': 'one\n', 'dir/b.txt': 'b\n' });
      const res = await sb.exec(h, sh('cat a.txt; printf two > a.txt; printf new > c.txt'));
      expect(res).toMatchObject({ exitCode: 0, timedOut: false, stdout: 'one\n' });
      const files = byPath(await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree })));
      expect((files.get('a.txt') as { content: Buffer }).content.toString()).toBe('two');
      expect((files.get('c.txt') as { content: Buffer }).content.toString()).toBe('new');
      expect((files.get('dir/b.txt') as { content: Buffer }).content.toString()).toBe('b\n');
      await sb.destroy(h);
    });

    it('passes stdin', creates(1), async () => {
      const h = await fresh();
      const res = await sb.exec(h, sh('cat', { stdin: 'hello stdin' }));
      expect(res.stdout).toBe('hello stdin');
      await sb.destroy(h);
    });

    it('exec sees exactly the given environment', creates(1), async () => {
      const h = await fresh();
      const given = { PATH, HOME: '/nonexistent-home', ASF_PROBE: 'x y=z' };
      const res = await sb.exec(h, {
        argv: ['/usr/bin/env'],
        env: given,
        cwdRel: STEP_DIRS.worktree,
        timeoutMs: 30_000,
      });
      expect(res.exitCode).toBe(0);
      const lines = res.stdout.split('\n').filter(Boolean).sort();
      expect(lines).toEqual(
        Object.entries(given)
          .map(([k, v]) => `${k}=${v}`)
          .sort(),
      );
      await sb.destroy(h);
    });

    it('getFiles: untracked files in, .git and ignored files out, symlink as link', creates(1), async () => {
      const h = await fresh({ 'a.txt': 'one\n', '.gitignore': 'ignored.txt\nbuild/\n' });
      const res = await sb.exec(
        h,
        sh(
          'printf u > untracked.txt; printf i > ignored.txt; mkdir -p build d; printf x > build/out; printf y > d/n.txt; ln -s a.txt link',
        ),
      );
      expect(res.exitCode).toBe(0);
      const entries = await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
      const files = byPath(entries);
      expect(files.has('untracked.txt')).toBe(true);
      expect(files.has('d/n.txt')).toBe(true);
      expect(files.has('a.txt')).toBe(true);
      expect(files.has('.gitignore')).toBe(true);
      expect(files.has('ignored.txt')).toBe(false);
      expect([...files.keys()].some((p) => p.startsWith('build'))).toBe(false);
      expect([...files.keys()].some((p) => p === '.git' || p.startsWith('.git/'))).toBe(false);
      expect(files.get('link')).toEqual({ path: 'link', type: 'symlink', linkTarget: 'a.txt' });
      await sb.destroy(h);
    });

    // The four process tests below allow 90 s, as the ssh suites' own `testTimeout` does: over ssh on
    // a GitHub-hosted runner each can take up to 40 s.
    it('timeout sets timedOut and leaves no process (double fork)', async () => {
      const h = await fresh();
      const marker = `977.${Math.floor(Math.random() * 1e6)}`;
      const t0 = Date.now();
      const res = await sb.exec(h, sh(`( sleep ${marker} & ) ; sleep ${marker}`, { timeoutMs: 1500 }));
      expect(res.timedOut).toBe(true);
      expect(Date.now() - t0).toBeLessThan(1500 + 20_000);
      expect(await processesMatching(env, marker)).toEqual([]);
      await sb.destroy(h);
    }, 90_000);

    it('every exec ends every process it started, even after a clean exit', async () => {
      const h = await fresh();
      const marker = `978.${Math.floor(Math.random() * 1e6)}`;
      const res = await sb.exec(h, sh(`( sleep ${marker} & ) ; echo done`));
      expect(res).toMatchObject({ exitCode: 0, timedOut: false });
      expect(res.stdout.trim()).toBe('done');
      expect(await processesMatching(env, marker)).toEqual([]);
      await sb.destroy(h);
    }, 90_000);

    it('caps stdout and stderr', async () => {
      const h = await fresh();
      const res = await sb.exec(
        h,
        sh(
          `head -c ${EXEC_STDERR_CAP_BYTES * 3} /dev/zero | tr '\\0' e >&2; head -c ${EXEC_STDOUT_CAP_BYTES + 300_000} /dev/zero | tr '\\0' o`,
        ),
      );
      expect(res.exitCode).toBe(0);
      expect(Buffer.byteLength(res.stderr)).toBeLessThanOrEqual(EXEC_STDERR_CAP_BYTES);
      expect(Buffer.byteLength(res.stderr)).toBeGreaterThan(0);
      expect(Buffer.byteLength(res.stdout)).toBeLessThanOrEqual(EXEC_STDOUT_CAP_BYTES);
      expect(Buffer.byteLength(res.stdout)).toBeGreaterThan(0);
      await sb.destroy(h);
    }, 90_000);

    it('destroy ends a running exec and every process of the step', async () => {
      const h = await fresh();
      const marker = `979.${Math.floor(Math.random() * 1e6)}`;
      // Longer than the test's limit, so only `destroy` can end this exec in time.
      const pending = sb.exec(h, sh(`( sleep ${marker} & ) ; sleep ${marker}`, { timeoutMs: 120_000 }));
      await new Promise((r) => setTimeout(r, 700));
      await sb.destroy(h);
      const res = await pending;
      expect(res.exitCode === 0).toBe(false);
      expect(await processesMatching(env, marker)).toEqual([]);
    }, 90_000);

    it('destroy is idempotent and leaves no folder', creates(1), async () => {
      const r = run();
      const h = await sb.create(r, step(), await opts());
      await sb.putFiles(h, tarFromFiles({ 'a.txt': 'x' }), STEP_DIRS.worktree);
      const dir = env.pathOf?.(h);
      if (dir) expect(existsSync(dir)).toBe(true);
      await sb.destroy(h);
      await sb.destroy(h);
      expect(await sb.list(r)).toEqual([]);
      if (dir) expect(existsSync(dir)).toBe(false);
      await expect(sb.exec(h, sh('true'))).rejects.toThrow();
    });

    it('list works per run and overall', creates(3), async () => {
      const a = run();
      const b = run();
      // Each on its own: a slow one must not hide in the time the other two leave.
      const took: number[] = [];
      const create = async (r: string) => {
        const options = await opts();
        const from = performance.now();
        const h = await sb.create(r, step(), options);
        took.push(performance.now() - from);
        return h;
      };
      const h1 = await create(a);
      const h2 = await create(a);
      const h3 = await create(b);
      expect((await sb.list(a)).map((h) => h.id).sort()).toEqual([h1.id, h2.id].sort());
      expect((await sb.list(b)).map((h) => h.id)).toEqual([h3.id]);
      const all = (await sb.list()).map((h) => h.id);
      for (const h of [h1, h2, h3]) expect(all).toContain(h.id);
      for (const h of [h1, h2, h3]) expect(h.id).toMatch(/^[A-Za-z0-9-]+$/);
      expect((await sb.list(a))[0]).toMatchObject({ runId: a });
      await Promise.all([h1, h2, h3].map((h) => sb.destroy(h)));
      expect(await sb.list(a)).toEqual([]);
      if (o.createLimitMs !== undefined)
        expect(Math.max(...took), 'the slowest create, in ms').toBeLessThan(o.createLimitMs);
    });

    it('putFiles keeps a symlink a link and refuses an escaping path', creates(1), async () => {
      const h = await sb.create(run(), step(), await opts());
      await sb.putFiles(
        h,
        tarFromEntries([
          { path: 'a.txt', type: 'file', content: Buffer.from('a') },
          { path: 'l', type: 'symlink', linkTarget: 'a.txt' },
        ]),
        STEP_DIRS.worktree,
      );
      const res = await sb.exec(h, sh('test -L l && cat l'));
      expect(res.stdout).toBe('a');
      await expect(sb.putFiles(h, tarFromFiles({ '../escape.txt': 'x' }), STEP_DIRS.worktree)).rejects.toThrow();
      await sb.destroy(h);
    });

    // Runtime invariant 9: a run reaches nothing outside its declared egress. `poc-vm` declares
    // `open` (decisions 47 and 55), so these cases are expected failures there: they stay visible.
    describe('egress escape (runtime 9)', () => {
      let probe: { host: string; port: number };
      let close: () => void = () => {};
      beforeAll(async () => {
        if (env.egressProbe) {
          probe = env.egressProbe;
          return;
        }
        const server = createServer((s) => s.end());
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
        const addr = server.address();
        probe = { host: '127.0.0.1', port: typeof addr === 'object' && addr ? addr.port : 0 };
        close = () => server.close();
      });
      afterAll(() => close());

      const tryEscape = async () => {
        const h = await fresh();
        const res = await sb.exec(h, {
          argv: ['/bin/bash', '-c', `exec 3<>/dev/tcp/${probe.host}/${probe.port} && echo connected`],
          env: { PATH },
          cwdRel: STEP_DIRS.worktree,
          timeoutMs: 15_000,
        });
        await sb.destroy(h);
        expect(res.stdout).not.toContain('connected');
      };
      it('cannot open a TCP connection outside its egress (expected failure when egress is open: decisions 47, 55)', async (ctx) => {
        const boundary = env.boundary ?? (sb as { boundary?: Boundary }).boundary ?? 'real';
        if (boundary === 'simulated') {
          // v0.6 (inv-48): a local process cannot close the network; skipped, never passed.
          ctx.skip();
          return;
        }
        if (sb.delivers().egress === 'open') {
          // Expected failure tied to decisions 47 and 55: the escape must succeed here.
          await expect(tryEscape()).rejects.toThrow();
        } else {
          await tryEscape();
        }
      }, 30_000);
    });
  });
}
