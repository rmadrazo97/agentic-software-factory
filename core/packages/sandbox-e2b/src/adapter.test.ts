// E2bSandbox against the fake E2B server: the safety invariants of plan-v0.6 that this adapter
// carries (inv-48 policy side, inv-49, inv-50, "the microVM holds no credential") and the fault
// table of V6-3 (500, timeout, a VM gone mid-exec, a half-uploaded tar).
import { randomUUID } from 'node:crypto';
import { readTar, SANDBOX_CREATE_RULES, type SandboxHandle, SandboxRefused, STEP_DIRS, tarFromFiles } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unexpectedCreateKeys } from './checks.js';
import { namespacesAvailable, type RecordedRequest, vmFilesContain } from './testing/fake-e2b-server.js';
import { type Rig, startEcho, startRig, TEST_API_KEY, TEST_TEMPLATE } from './testing/harness.js';
import { LOCKDOWN_BIN } from './vm.js';

const ns = await namespacesAvailable();
const PATH = '/usr/local/bin:/usr/bin:/bin';
const sh = (script: string, extra: { timeoutMs?: number; env?: Record<string, string> } = {}) => ({
  argv: ['/bin/sh', '-c', script],
  env: extra.env ?? { PATH },
  cwdRel: STEP_DIRS.worktree,
  timeoutMs: extra.timeoutMs ?? 30_000,
});

describe.skipIf(!ns.ok)('E2bSandbox on the fake E2B server', () => {
  let rig: Rig;

  beforeAll(async () => {
    rig = await startRig();
  });
  afterAll(async () => {
    await rig?.close();
  });

  async function fresh(files: Record<string, string> = { 'a.txt': 'one\n' }): Promise<SandboxHandle> {
    const h = await rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy });
    const created = rig.fake.requests.filter((r) => r.op === 'create').length;
    expect(created).toBeGreaterThan(0);
    await rig.adapter.putFiles(h, tarFromFiles(files), STEP_DIRS.worktree);
    return h;
  }

  it('a full step: put, exec, get, destroy', async () => {
    const h = await fresh({ 'a.txt': 'one\n' });
    const r = await rig.adapter.exec(h, sh('cat a.txt; printf two > b.txt'));
    expect(r).toMatchObject({ exitCode: 0, stdout: 'one\n', timedOut: false });
    const names = (await readTar(await rig.adapter.getFiles(h, { kind: 'worktree', srcRel: 'worktree' }))).map(
      (e) => e.path,
    );
    expect(names.sort()).toEqual(['a.txt', 'b.txt']);
    await rig.adapter.destroy(h);
    expect(rig.fake.liveIds()).not.toContain(h.id);
  });

  it('the lockdown got the proxy address, port and CA, run as root through the template script', async () => {
    const h = await fresh();
    const port = Number(new URL(rig.proxy.url).port);
    expect(rig.fake.lockdowns.get(h.id)).toMatchObject({ ip: '127.0.0.1', port, caPem: rig.proxy.caPem.trim() });
    const rootStarts = rig.fake.requests.filter((r) => r.op === 'start' && r.user === 'root');
    for (const r of rootStarts) expect((r.json as { process: { cmd: string } }).process.cmd).toBe(LOCKDOWN_BIN);
    await rig.adapter.destroy(h);
  });

  it('inv-48 (policy, on the fake): the proxy address and port are the only way out', async () => {
    const h = await fresh();
    const proxyPort = Number(new URL(rig.proxy.url).port);
    const tryTcp = (port: number) =>
      rig.adapter.exec(h, {
        argv: ['/bin/bash', '-c', `exec 3<>/dev/tcp/127.0.0.1/${port} && echo ping >&3 && head -n1 <&3`],
        env: { PATH },
        cwdRel: STEP_DIRS.worktree,
        timeoutMs: 10_000,
      });
    // The fake forwards the allowed destination when it can bring the VM's loopback up (ip or python3).
    if (rig.fake.lockdowns.get(h.id)?.forwarding) {
      expect((await tryTcp(proxyPort)).stdout).toBe('ping\n');
    }
    // The proxy's address on another port (the seat listener's, say) and any other address fail.
    const other = await tryTcp(proxyPort === 65535 ? 65534 : proxyPort + 1);
    expect(other.exitCode).not.toBe(0);
    const pub = await rig.adapter.exec(h, sh('exec 3<>/dev/tcp/1.1.1.1/443 && echo connected', { timeoutMs: 10_000 }));
    expect(pub.stdout).not.toContain('connected');
    await rig.adapter.destroy(h);
  });

  it('the probe never counts the proxy itself as an escape', async () => {
    const { E2bSandbox } = await import('./adapter.js');
    const { HttpE2bClient } = await import('./http-client.js');
    const port = Number(new URL(rig.proxy.url).port);
    const sb = new E2bSandbox({
      client: new HttpE2bClient({ apiUrl: rig.fake.url, apiKey: TEST_API_KEY, envdUrl: () => rig.fake.url }),
      templateId: 'asf-step',
      templateDigest: 'b-0123456789abcdef',
      checkKvm: async () => true,
      probes: [{ host: '127.0.0.1', port }],
      hostProbePorts: [port],
    });
    const h = await sb.create(randomUUID(), randomUUID(), { proxy: rig.proxy });
    await sb.destroy(h);
  });

  it('inv-48: with the seat listener live on the proxy address, the probe finds it closed and create passes', async () => {
    const { E2bSandbox } = await import('./adapter.js');
    const { HttpE2bClient } = await import('./http-client.js');
    const seat = await startEcho();
    try {
      const sb = new E2bSandbox({
        client: new HttpE2bClient({ apiUrl: rig.fake.url, apiKey: TEST_API_KEY, envdUrl: () => rig.fake.url }),
        templateId: TEST_TEMPLATE.templateID,
        templateDigest: TEST_TEMPLATE.buildID,
        checkKvm: async () => true,
        probes: [],
        hostProbePorts: [],
        seatPort: seat.port,
      });
      const h = await sb.create(randomUUID(), randomUUID(), { proxy: rig.proxy });
      const probe = rig.fake.requests
        .filter((r) => r.op === 'start' && r.sandboxId === h.id)
        .map((r) => JSON.stringify(r.json));
      expect(probe.some((j) => j.includes(`127.0.0.1:${seat.port}`))).toBe(true);
      await sb.destroy(h);
    } finally {
      await new Promise<void>((r) => seat.server.close(() => r()));
    }
  });

  it('no Docker socket inside', async () => {
    const h = await fresh();
    const r = await rig.adapter.exec(h, sh('test -e /var/run/docker.sock; echo $?'));
    expect(r.stdout.trim()).toBe('1');
    await rig.adapter.destroy(h);
  });

  it('a hostile file name is exported as a name, never read as a tar option', async () => {
    const h = await fresh();
    const r = await rig.adapter.exec(h, sh(`touch -- '--checkpoint=1' '--checkpoint-action=exec=touch pwned'`));
    expect(r.exitCode).toBe(0);
    const names = (await readTar(await rig.adapter.getFiles(h, { kind: 'worktree', srcRel: 'worktree' }))).map(
      (e) => e.path,
    );
    expect(names).toContain('--checkpoint-action=exec=touch pwned');
    expect(names).not.toContain('pwned');
    const after = await rig.adapter.exec(h, sh('test -e pwned; echo $?'));
    expect(after.stdout.trim()).toBe('1');
    await rig.adapter.destroy(h);
  });

  it('the microVM holds no credential: no key or token in any request into it, in its files or its environment', async () => {
    const h = await fresh();
    const env = await rig.adapter.exec(h, {
      argv: ['/usr/bin/env'],
      env: { PATH },
      cwdRel: 'worktree',
      timeoutMs: 10_000,
    });
    expect(env.stdout.trim()).toBe(`PATH=${PATH}`);
    const procEnv = await rig.adapter.exec(h, sh('cat /proc/$$/environ | tr "\\0" "\\n"'));
    expect(procEnv.stdout.trim()).toBe(`PATH=${PATH}`);
    // Every secret in play: the control-plane key and each envd access token the fake issued.
    const tokens = new Set([TEST_API_KEY, ...rig.fake.accessTokens()]);
    expect(tokens.size).toBeGreaterThan(1);
    for (const r of rig.fake.requests.filter((x) => x.api === 'envd')) {
      const visible = JSON.stringify({ json: r.json, query: r.query }) + (r.bytes?.toString('latin1') ?? '');
      for (const t of tokens) expect(visible).not.toContain(t);
    }
    for (const t of tokens) expect(await vmFilesContain(rig.fake.homeOf(h.id), t)).toEqual([]);
    await rig.adapter.destroy(h);
  });

  it('inv-49: every create and process request the fake received holds only allow-listed keys', () => {
    const creates = rig.fake.requests.filter((r) => r.op === 'create');
    expect(creates.length).toBeGreaterThan(0);
    for (const r of creates) {
      expect(unexpectedCreateKeys(r.json)).toEqual([]);
      expect(r.json).toMatchObject({
        secure: true,
        allow_internet_access: false,
        network: { allowOut: ['127.0.0.1'] },
      });
    }
    const starts = rig.fake.requests.filter((r) => r.op === 'start');
    expect(starts.length).toBeGreaterThan(0);
    for (const r of starts) {
      const body = r.json as { process: Record<string, unknown>; stdin?: unknown };
      expect(Object.keys(body).sort()).toEqual(['process', 'stdin']);
      expect(Object.keys(body.process).sort()).toEqual(['args', 'cmd', 'cwd', 'envs']);
      expect(body.process.envs).toEqual({});
      expect(body.stdin).toBe(false);
    }
    for (const r of rig.fake.requests.filter((x) => x.op === 'upload' || x.op === 'download')) {
      expect(Object.keys(r.query).sort()).toEqual(['path', 'username']);
      expect(r.query.username).toBe('asf');
      expect(r.query.path?.startsWith('/home/asf/.asf-io/')).toBe(true);
    }
  });

  it('inv-50: no KVM refuses before any create request', async () => {
    const before = rig.fake.requests.filter((r) => r.op === 'create').length;
    const { E2bSandbox } = await import('./adapter.js');
    const { HttpE2bClient } = await import('./http-client.js');
    const sb = new E2bSandbox({
      client: new HttpE2bClient({ apiUrl: rig.fake.url, apiKey: TEST_API_KEY, envdUrl: () => rig.fake.url }),
      templateId: 'asf-step',
      templateDigest: 'b-0123456789abcdef',
      checkKvm: async () => false,
    });
    const err = await sb.create(randomUUID(), randomUUID(), { proxy: rig.proxy }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual([SANDBOX_CREATE_RULES.isolationUnavailable]);
    expect(rig.fake.requests.filter((r) => r.op === 'create').length).toBe(before);
  });

  describe('fault table', () => {
    it('create answered 500: SandboxError transport, no sandbox left', async () => {
      const live = rig.fake.liveIds().length;
      rig.fake.failNext('create', { status: 500 });
      await expect(rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy })).rejects.toMatchObject({
        code: 'transport',
      });
      expect(rig.fake.liveIds().length).toBe(live);
    });

    it('templates answered 500: fails closed before any create', async () => {
      const before = rig.fake.requests.filter((r) => r.op === 'create').length;
      rig.fake.failNext('templates', { status: 500 });
      await expect(rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy })).rejects.toMatchObject({
        code: 'transport',
      });
      expect(rig.fake.requests.filter((r) => r.op === 'create').length).toBe(before);
    });

    it('destroy answered 500 throws; a retry ends it', async () => {
      const h = await fresh();
      rig.fake.failNext('delete', { status: 500 });
      await expect(rig.adapter.destroy(h)).rejects.toMatchObject({ code: 'transport' });
      await expect(rig.adapter.exec(h, sh('true'))).rejects.toMatchObject({ code: 'unknown-handle' });
      await rig.adapter.destroy(h);
      expect(rig.fake.liveIds()).not.toContain(h.id);
    });

    it('a VM gone mid-exec: SandboxError transport', async () => {
      const h = await fresh();
      rig.fake.failNext('start', 'vanish-after-start');
      await expect(rig.adapter.exec(h, sh('sleep 10'))).rejects.toMatchObject({ code: 'transport' });
      await rig.adapter.destroy(h);
    });

    it('a half-uploaded tar: refused, nothing extracted', async () => {
      const h = await fresh({ 'a.txt': 'one\n' });
      rig.fake.failNext('upload', 'truncate-upload');
      await expect(
        rig.adapter.putFiles(h, tarFromFiles({ 'big.txt': 'x'.repeat(50_000) }), STEP_DIRS.worktree),
      ).rejects.toMatchObject({ code: 'transport' });
      const ls = await rig.adapter.exec(h, sh('ls'));
      expect(ls.stdout.trim()).toBe('a.txt');
      await rig.adapter.destroy(h);
    });

    it('an upload cut off: SandboxError transport', async () => {
      const h = await fresh();
      rig.fake.failNext('upload', 'cut-upload');
      await expect(rig.adapter.putFiles(h, tarFromFiles({ 'b.txt': 'b' }), STEP_DIRS.worktree)).rejects.toMatchObject({
        code: 'transport',
      });
      await rig.adapter.destroy(h);
    });
  });
});

describe.skipIf(!ns.ok)('E2bSandbox on a provider that leaves the network open', () => {
  let rig: Rig;
  beforeAll(async () => {
    rig = await startRig({ fake: { leaveNetworkOpen: true } });
  });
  afterAll(async () => {
    await rig?.close();
  });

  it('the in-VM probe reaches outside: create refuses host-reachable and the VM is gone', async () => {
    const err = await rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual(['host-reachable']);
    expect((err as SandboxRefused).refusals[0]?.message).toMatch(/reached 1 destination/);
    expect(rig.fake.liveIds()).toEqual([]);
    expect(rig.fake.requests.some((r: RecordedRequest) => r.op === 'delete')).toBe(true);
  });
});

describe.skipIf(!ns.ok)('E2bSandbox on an open network with a live seat listener', () => {
  let rig: Rig;
  let seat: Awaited<ReturnType<typeof startEcho>>;
  beforeAll(async () => {
    seat = await startEcho();
    rig = await startRig({
      fake: { leaveNetworkOpen: true },
      adapter: { probes: [], hostProbePorts: [], seatPort: seat.port },
    });
  });
  afterAll(async () => {
    await rig?.close();
    await new Promise<void>((r) => seat?.server.close(() => r()));
  });

  it('inv-48: the seat listener answers from inside: create refuses host-reachable and the VM is gone', async () => {
    const err = await rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual(['host-reachable']);
    expect(rig.fake.liveIds()).toEqual([]);
  });
});

describe.skipIf(!ns.ok)('E2bSandbox when create times out after the VM was made', () => {
  let rig: Rig;
  beforeAll(async () => {
    rig = await startRig({ requestTimeoutMs: 1500 });
  });
  afterAll(async () => {
    await rig?.close();
  });

  it('the orphan is found by metadata and killed', async () => {
    rig.fake.failNext('create', 'hang-after-create');
    await expect(rig.adapter.create(randomUUID(), randomUUID(), { proxy: rig.proxy })).rejects.toMatchObject({
      code: 'transport',
    });
    expect(rig.fake.liveIds()).toEqual([]);
  });
});
