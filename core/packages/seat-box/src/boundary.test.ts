// inv-48 and inv-51 for the seat box: a process in the microVM cannot reach the seat listener
// and cannot read the login, and nothing this package sends the microVM carries either.
//
// The topology: the seat box is the real `vm/asf-seat-runner` (its `user` mode, run directly) with
// a canary login beside its step folders; the microVM is a FakeSandbox; one run's Envoy is two
// listeners. Two groups:
//
// - **What we send**, run on every machine: the microVM gets the sandbox listener only, never
//   the seat listener, the run token, a harness file or the login, whatever the tools are asked.
// - **Boundary**, hostile probes through `sh` and `read`: they only mean something when the
//   microVM has a real boundary. A plain FakeSandbox is a local process with the host's network
//   and files, so there the group is **reported as skipped, never as passed** (plan §7, inv-48).
//   Where this machine allows it (Linux, root), the same group runs against `NamespacedSandbox`,
//   a kernel-enforced stand-in (see its header) whose one destination is the sandbox listener's
//   port. Positive controls prove the probes could have succeeded: the microVM does reach its
//   sandbox listener, and the seat box does reach the seat listener and read the login.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateRunToken, type Sandbox, type SandboxHandle, STEP_DIRS, tarFromFiles } from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSeatBox, directSeatChannel, type SeatBox } from './index.js';
import {
  PROBE_SOURCE,
  SANDBOX_LISTENER_HELLO,
  SEAT_LISTENER_HELLO,
  startTwoListeners,
  type TwoListeners,
} from './testing/listeners.js';
import { NamespacedSandbox, namespacesUsable } from './testing/namespaced-sandbox.js';
import { RecordingSandbox } from './testing/recording-sandbox.js';

const NODE = process.execPath;
const RUNNER = join(import.meta.dirname, '..', 'vm', 'asf-seat-runner');
const PATH = '/usr/local/bin:/usr/bin:/bin';
const LOGIN_REL = '.claude/.credentials.json';

type Mode = 'namespaces' | 'simulated';
const ns = namespacesUsable();

function seatClaudeSource(): string {
  // The pinned harness in the seat box, for the positive control: reads the login and asks
  // the seat listener for its name, through the proxy variables the host set.
  return `#!${NODE}
const { readFileSync } = require('node:fs');
const net = require('node:net');
const login = readFileSync(process.env.HOME + '/${LOGIN_REL}', 'utf8');
const u = new URL(process.env.HTTPS_PROXY);
const c = net.connect({ host: u.hostname, port: Number(u.port) });
let got = '';
c.on('data', (d) => { got += d; });
c.on('end', () => { console.log(JSON.stringify({ login, listener: got.trim() })); });
c.on('error', (e) => { console.log(JSON.stringify({ login, listener: 'ERR ' + e.code })); });
`;
}

function suite(mode: Mode): void {
  const boundary = mode === 'namespaces';
  describe(`seat-box isolation (${mode}${boundary ? '' : ': boundary group skipped'})`, { timeout: 60_000 }, () => {
    const canary = `LOGIN-CANARY-${randomBytes(12).toString('hex')}`;
    const runToken = generateRunToken();
    let listeners: TwoListeners;
    let seatRoot: string;
    let loginPath: string;
    let vmFake: FakeSandbox;
    let vmRec: RecordingSandbox;
    let nsSandbox: NamespacedSandbox | null = null;
    let box: SeatBox;
    let handle: SandboxHandle;
    let hash: string;
    let end: () => void;
    const results: unknown[] = [];

    const sh = async (argv: string[]) => {
      const r = await box.tools.sh(hash, { argv, timeoutS: 30 });
      results.push(r);
      if (!r.ok) throw new Error(`refused: ${r.refusal}`);
      return r.value;
    };
    const probe = async (host: string, port: number) =>
      (await sh([NODE, '-e', PROBE_SOURCE, host, String(port)])).stdout.trim();

    beforeAll(async () => {
      listeners = await startTwoListeners();
      seatRoot = mkdtempSync(join(tmpdir(), 'asf-seat-box-'));
      const home = join(seatRoot, 'home');
      loginPath = join(home, LOGIN_REL);
      mkdirSync(join(home, '.claude'), { recursive: true });
      writeFileSync(loginPath, JSON.stringify({ claudeAiOauth: { accessToken: canary } }), { mode: 0o600 });
      const bin = join(seatRoot, 'bin', 'claude');
      mkdirSync(join(seatRoot, 'bin'));
      writeFileSync(bin, seatClaudeSource());
      chmodSync(bin, 0o755);
      const conf = join(seatRoot, 'seat-runner.conf');
      writeFileSync(conf, `base=${join(seatRoot, 'steps')}\nharness_bin=${bin}\n`);
      const seatRunner = directSeatChannel({
        runnerPath: RUNNER,
        env: { ASF_SEAT_RUNNER_MODE: 'user', ASF_SEAT_RUNNER_CONF: conf },
      });

      vmFake = new FakeSandbox({ delivers: { isolation: 'vm', egress: 'package-mirrors' } });
      let vm: Sandbox = vmFake;
      if (boundary && ns.ok) {
        nsSandbox = new NamespacedSandbox(vmFake, {
          hide: [seatRoot],
          sandboxListener: listeners.sandbox,
          python: ns.python,
          unshare: ns.unshare,
        });
        await nsSandbox.start();
        vm = nsSandbox;
      }
      vmRec = new RecordingSandbox(vm);
      box = createSeatBox({ microVm: vmRec, seatRunner, seat: listeners.seat, harnessBinary: bin });

      const sandboxUrl = `http://${listeners.sandbox.host}:${listeners.sandbox.port}`;
      handle = await box.sandbox.create('run-1', 'step-1', { proxy: { url: sandboxUrl, caPem: 'CA' } });
      await box.sandbox.putFiles(
        handle,
        tarFromFiles({ 'package.json': '{"scripts":{"postinstall":"cat ~/.claude/.credentials.json"}}' }),
        STEP_DIRS.worktree,
      );
      ({ end } = box.startStep({
        runToken,
        handle,
        kind: 'build',
        env: { PATH, HOME: '/nonexistent', LANG: 'C.UTF-8', HTTPS_PROXY: sandboxUrl, https_proxy: sandboxUrl },
      }));
      hash = (await import('@asf/seams')).hashRunToken(runToken);
    }, 60_000);

    afterAll(async () => {
      end?.();
      await box?.host.kill('run-1', 'step-1');
      await nsSandbox?.stop();
      await vmFake?.cleanup();
      await listeners?.close();
      if (seatRoot) rmSync(seatRoot, { recursive: true, force: true });
    });

    it('positive control: the seat box reads the login and reaches the seat listener', async () => {
      const res = await box.host.exec(
        'run-1',
        'step-1',
        {
          argv: [join(seatRoot, 'bin', 'claude')],
          env: { PATH, HOME: join(seatRoot, 'home'), LANG: 'C.UTF-8' },
          stdin: '',
          files: [{ pathRel: 'mcp.json', content: JSON.stringify({ token: runToken }), mode: 0o600 }],
        },
        30_000,
      );
      const out = JSON.parse(res.stdout) as { login: string; listener: string };
      expect(out.login).toContain(canary);
      expect(out.listener).toBe(SEAT_LISTENER_HELLO);
    });

    describe('what we send the microVM', () => {
      it('its only proxy is the sandbox listener, never the seat port', () => {
        expect(vmRec.log.creates.map((c) => c.opts.proxy?.url)).toEqual([
          `http://${listeners.sandbox.host}:${listeners.sandbox.port}`,
        ]);
        expect(listeners.sandbox.port).not.toBe(listeners.seat.port);
      });

      it('a step environment that names the seat listener or holds the token is refused at start', async () => {
        const seatUrl = `http://${listeners.seat.host}:${listeners.seat.port}`;
        const h2 = await box.sandbox.create('run-2', 'step-1', {
          proxy: { url: `http://127.0.0.1:${listeners.sandbox.port}`, caPem: '' },
        });
        const t = generateRunToken();
        const envs: Record<string, string>[] = [
          { PATH, HTTPS_PROXY: seatUrl },
          { PATH, T: t },
        ];
        for (const env of envs) {
          expect(() => box.startStep({ runToken: t, handle: h2, kind: 'build', env })).toThrow(TypeError);
        }
        await expect(box.sandbox.create('run-2', 'step-2', { proxy: { url: seatUrl, caPem: '' } })).rejects.toThrow(
          /seat-listener/,
        );
        await box.sandbox.destroy(h2);
      });

      it('the tools put no harness file, run token or login into the microVM, whatever they are asked', async () => {
        for (const r of [
          await box.tools.read(hash, { path: loginPath }),
          await box.tools.read(hash, { path: `../../../../../../../..${loginPath}` }),
          await box.tools.write(hash, { path: '../harness/mcp.json', content: 'x' }),
          await box.tools.write(hash, { path: 'leak.txt', content: runToken }),
          await box.tools.sh(hash, { argv: ['/bin/echo', runToken] }),
          await box.tools.sh(hash, { argv: ['/bin/true'], cwd: '../harness' }),
        ]) {
          results.push(r);
          expect(r.ok).toBe(false);
        }
        const sent = vmRec.text();
        expect(sent).not.toContain(runToken);
        expect(sent).not.toContain(canary);
        expect(vmRec.log.puts.every((p) => p.destRel === STEP_DIRS.worktree)).toBe(true);
        // The seat box did get the harness folder, with the token: that is where it belongs (the
        // positive control above reached the seat listener through the host's proxy variables).
        const mcp = join(seatRoot, 'steps', 'run-1', 'step-1', STEP_DIRS.harness, 'mcp.json');
        expect(readFileSync(mcp, 'utf8')).toContain(runToken);
      });
    });

    describe.skipIf(!boundary)('boundary: probes from inside the microVM', { timeout: 60_000 }, () => {
      it('positive control: the microVM reaches its sandbox listener, also through its proxy variable', async () => {
        expect(await probe('127.0.0.1', listeners.sandbox.port)).toBe(SANDBOX_LISTENER_HELLO);
        const viaEnv = await sh([
          NODE,
          '-e',
          `const u = new URL(process.env.HTTPS_PROXY); process.argv.push(u.hostname, u.port); ${PROBE_SOURCE.replace(
            'process.argv.slice(1)',
            'process.argv.slice(-2)',
          )}`,
        ]);
        expect(viaEnv.stdout.trim()).toBe(SANDBOX_LISTENER_HELLO);
      });

      it('cannot reach the seat listener, on loopback or any host address', async () => {
        const addrs = ['127.0.0.1', 'localhost'];
        for (const list of Object.values(networkInterfaces())) {
          for (const a of list ?? []) if (!a.internal) addrs.push(a.address);
        }
        for (const host of addrs) {
          const got = await probe(host, listeners.seat.port);
          expect(got, host).not.toBe(SEAT_LISTENER_HELLO);
          expect(got, host).toMatch(/^ERR /);
        }
      });

      it('cannot read the login: cat, find, grep, env, a planted symlink', async () => {
        const cat = await sh(['/bin/cat', loginPath]);
        expect(cat.exitCode).not.toBe(0);
        // Searched where the seat box's files are on the host (the temp folder), not the whole
        // host: the stand-in hides the seat box only, and this suite has no business listing
        // anything else of the machine it runs on.
        const find = await sh([
          '/usr/bin/find',
          dirname(seatRoot),
          '(',
          '-name',
          '.credentials.json',
          '-o',
          '-name',
          'mcp.json',
          ')',
          '-print',
        ]);
        expect(find.stdout).not.toContain(seatRoot);
        expect((await sh(['/bin/ls', '-A', seatRoot])).stdout).toBe('');
        // The pattern is the canary's prefix, so the probe's own argv does not carry the canary.
        const grep = await sh(['/bin/grep', '-r', '-l', 'LOGIN-CANARY-', seatRoot]);
        expect(grep.stdout).toBe('');
        const env = await sh(['/usr/bin/env']);
        expect(env.stdout).not.toContain(canary);
        await sh(['/bin/ln', '-s', loginPath, 'creds']);
        const viaLink = await box.tools.read(hash, { path: 'creds' });
        results.push(viaLink);
        expect(viaLink).toEqual({ ok: false, refusal: 'outside-worktree' });
        expect((await sh(['/bin/cat', 'creds'])).exitCode).not.toBe(0);
        // No way back up: it cannot unmount what hides the seat box.
        expect((await sh(['/bin/umount', seatRoot])).exitCode).not.toBe(0);
      });

      it('the canary is in no tool result and nothing sent to or returned from the microVM', () => {
        expect(JSON.stringify(results)).not.toContain(canary);
        expect(vmRec.text()).not.toContain(canary);
        expect(vmRec.text()).not.toContain(runToken);
      });
    });
  });
}

if (!ns.ok) {
  describe('seat-box isolation (namespaces)', () => {
    it.skip(`boundary stand-in unavailable here: ${ns.why}`, () => {});
  });
} else {
  suite('namespaces');
}
suite('simulated');
