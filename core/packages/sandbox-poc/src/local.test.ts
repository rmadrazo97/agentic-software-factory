// Decision 80: local mode's open-local proxy and its in-VM `sandbox` harness host (draft decision 85).
import { type EgressPlan, ProxyRefused, SandboxError, tarFromFiles } from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunnerChannel } from './channel.js';
import {
  isOpenEgress,
  OPEN_EGRESS,
  OPEN_LOCAL_PROXY,
  OPEN_LOCAL_RULES,
  OpenLocalProxy,
  vmSandboxHost,
} from './local.js';
import { PocVmSandbox } from './poc-vm.js';

const plan = (o: Partial<EgressPlan> = {}): EgressPlan => ({
  runId: 'r1',
  sandbox: { mirrors: [], tunnels: [], open: true, inject: [] },
  seat: null,
  ...o,
});

async function rulesOf(p: Promise<unknown>): Promise<string[]> {
  const e = await p.catch((err: unknown) => err);
  expect(e).toBeInstanceOf(ProxyRefused);
  return (e as ProxyRefused).refusals.map((r) => r.rule);
}

describe('OpenLocalProxy (decision 80)', () => {
  it('starts nothing: a handle with no listener, listed until stopped (idempotent)', async () => {
    const p = new OpenLocalProxy();
    expect(p.adapter).toBe(OPEN_LOCAL_PROXY);
    expect(p.carriesModelRule).toBe(false);
    const h = await p.start(plan(), {});
    expect(h).toMatchObject({ runId: 'r1', seat: null, sandbox: { url: '', caPem: '' } });
    expect(isOpenEgress(h.sandbox)).toBe(true);
    expect((await p.list()).map((x) => x.id)).toEqual([h.id]);
    expect(await p.list('other')).toEqual([]);
    expect(await p.denials(h)).toEqual([]);
    await p.stop(h);
    await p.stop(h);
    expect(await p.list('r1')).toEqual([]);
  });

  it('draft decision 85: accepts the MCP door rule (reached through the ssh forward) and starts nothing for it', async () => {
    const p = new OpenLocalProxy();
    const h = await p.start(plan({ mcp: { port: 7462, path: '/mcp' } }), {});
    expect(h).toMatchObject({ runId: 'r1', seat: null, sandbox: { url: '', caPem: '' } });
    await p.stop(h);
    expect(await p.list()).toEqual([]);
  });

  it('refuses what open egress must never carry: a model rule, a secret, an inject rule, a malformed MCP rule', async () => {
    const p = new OpenLocalProxy();
    const model = { host: 'api.anthropic.com', paths: ['/v1/messages'], secretRef: 'k', methods: ['POST'] };
    expect(await rulesOf(p.start(plan({ model } as Partial<EgressPlan>), {}))).toContain(OPEN_LOCAL_RULES.modelRule);
    expect(await rulesOf(p.start(plan(), { k: 'v' }))).toEqual([OPEN_LOCAL_RULES.secret]);
    const inject = [
      { host: 'x.example.com', header: 'authorization', secretRef: 'c', methods: ['GET'], pathPrefix: '/' },
    ];
    expect(
      await rulesOf(
        p.start(
          plan({ sandbox: { mirrors: [], tunnels: [], open: true, inject } } as unknown as Partial<EgressPlan>),
          {},
        ),
      ),
    ).toEqual([OPEN_LOCAL_RULES.inject]);
    expect(await rulesOf(p.start(plan({ mcp: { port: 0, path: '/mcp' } }), {}))).toEqual([OPEN_LOCAL_RULES.mcp]);
    expect(await rulesOf(p.start(plan({ mcp: { port: 1, path: 'mcp' } }), {}))).toEqual([OPEN_LOCAL_RULES.mcp]);
    expect(await rulesOf(p.start(plan({ runId: 'bad id' }), {}))).toEqual([OPEN_LOCAL_RULES.badRunId]);
    expect(await p.list()).toEqual([]);
  });

  it('never calls back on exit (nothing runs)', async () => {
    const p = new OpenLocalProxy();
    const h = await p.start(plan(), {});
    let called = false;
    p.onExit(h, () => {
      called = true;
    });
    await p.stop(h);
    expect(called).toBe(false);
  });
});

describe('PocVmSandbox and the open-local spec', () => {
  const script = (body: string): RunnerChannel => ({ prefix: ['/bin/sh', '-c', body, 'runner'] });

  it('accepts exactly OPEN_EGRESS and still refuses any real proxy before calling the runner', async () => {
    const ok = new PocVmSandbox({ channel: script('[ "$1" = create ] || exit 9') });
    await expect(ok.create('r1', 's1', { proxy: { ...OPEN_EGRESS } })).resolves.toMatchObject({ runId: 'r1' });
    const never = new PocVmSandbox({ channel: script('exit 0') });
    for (const proxy of [
      { url: 'http://10.0.0.1:1', caPem: '' },
      { url: '', caPem: 'pem' },
      { url: 'x', caPem: '' },
    ]) {
      const e = await never.create('r1', 's1', { proxy }).catch((err: unknown) => err);
      expect(e).toBeInstanceOf(SandboxError);
      expect((e as SandboxError).code).toBe('internal');
    }
    expect(isOpenEgress(undefined)).toBe(false);
  });
});

describe('vmSandboxHost (draft decision 85)', () => {
  let vm: FakeSandbox;
  afterEach(async () => vm?.cleanup());

  it('runs the harness in the step’s own VM folder, with its files in the harness folder', async () => {
    vm = new FakeSandbox({ delivers: { isolation: 'poc-vm', egress: 'open' } });
    const host = vmSandboxHost(vm);
    expect(host.name).toBe('sandbox');
    expect(host.digest).toBeUndefined();
    expect(host.holdsLogin).toBe(true);
    const h = await vm.create('r1', 's1', {});
    await vm.putFiles(h, tarFromFiles({ 'a.txt': 'hi' }), 'worktree');
    const res = await host.exec(
      'r1',
      's1',
      {
        argv: ['/bin/sh', '-c', 'cat a.txt; cat ../harness/kit.md'],
        env: { PATH: '/usr/bin:/bin' },
        stdin: '',
        files: [{ pathRel: 'kit.md', content: 'kit', mode: 0o600 }],
      },
      10_000,
    );
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toBe('hikit');
    await host.kill('r1', 's1');
    expect(await vm.list('r1')).toEqual([]);
  });

  it('fails closed for a step with no VM folder', async () => {
    vm = new FakeSandbox();
    const e = await vmSandboxHost(vm)
      .exec('r1', 'nope', { argv: ['/bin/true'], env: {}, stdin: '', files: [] }, 1000)
      .catch((err: unknown) => err);
    expect(e).toBeInstanceOf(SandboxError);
    expect((e as SandboxError).code).toBe('unknown-handle');
    await vmSandboxHost(vm).kill('r1', 'nope');
  });
});
