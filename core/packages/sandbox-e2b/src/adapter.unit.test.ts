// E2bSandbox over a scripted in-memory client: the fail-closed checks and the control-plane
// faults, on any machine (no namespaces needed).
import { SANDBOX_CREATE_RULES, SandboxError, SandboxRefused } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { E2B_CREATE_RULES, E2bSandbox } from './adapter.js';
import { buildCreateRequest } from './checks.js';
import {
  E2bApiError,
  type E2bClient,
  type E2bCreateRequest,
  type E2bListed,
  type ProcessEvent,
  type ProcessSpec,
} from './client.js';
import { TEST_CA_PEM, TEST_TEMPLATE } from './testing/harness.js';
import { LOCKDOWN_BIN, PROBE_DONE, PROBE_PROXY_OK } from './vm.js';

class ScriptedClient implements E2bClient {
  calls: string[] = [];
  created: E2bCreateRequest[] = [];
  listed: E2bListed[] = [];
  killed: string[] = [];
  failTemplates = false;
  failCreate: 'status' | 'orphan' | null = null;
  failKill = 0;
  async listTemplates() {
    this.calls.push('templates');
    if (this.failTemplates) throw new E2bApiError(500, 'list templates');
    return [TEST_TEMPLATE];
  }
  async createSandbox(req: E2bCreateRequest) {
    this.calls.push('create');
    this.created.push(req);
    if (this.failCreate === 'orphan') {
      this.listed.push({ sandboxID: 'iorphan', templateID: req.templateID, metadata: { ...req.metadata } });
    }
    if (this.failCreate) throw new E2bApiError(this.failCreate === 'status' ? 500 : 0, 'create sandbox');
    return { sandboxID: 'i1', templateID: req.templateID, envdAccessToken: 'tok', domain: null, envdVersion: null };
  }
  async listSandboxes(md: Record<string, string>) {
    this.calls.push(`list ${JSON.stringify(md)}`);
    return this.listed;
  }
  async killSandbox(id: string) {
    this.calls.push(`kill ${id}`);
    if (this.failKill > 0) {
      this.failKill -= 1;
      throw new E2bApiError(500, 'kill sandbox');
    }
    this.killed.push(id);
    this.listed = this.listed.filter((s) => s.sandboxID !== id);
    return 'killed' as const;
  }
  // biome-ignore lint/correctness/useYield: never reached in these tests
  async *startProcess(_c: unknown, _s: ProcessSpec): AsyncIterable<ProcessEvent> {
    throw new E2bApiError(0, 'start process');
  }
  async signalProcess() {}
  async uploadFile() {}
  async downloadFile(): Promise<Buffer> {
    return Buffer.alloc(0);
  }
}

const proxy = { url: 'http://10.0.0.5:3128', caPem: TEST_CA_PEM };
const make = (client: ScriptedClient, kvm = true) =>
  new E2bSandbox({
    client,
    templateId: TEST_TEMPLATE.templateID,
    templateDigest: TEST_TEMPLATE.buildID,
    checkKvm: async () => kvm,
  });

async function refusal(p: Promise<unknown>): Promise<string[]> {
  try {
    await p;
  } catch (err) {
    if (err instanceof SandboxRefused) return err.refusals.map((r) => r.rule);
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('create fails closed before any microVM exists (inv-47, inv-50)', () => {
  it('no KVM: isolation-unavailable, no create call', async () => {
    const c = new ScriptedClient();
    expect(await refusal(make(c, false).create('r', 's', { proxy }))).toEqual([
      SANDBOX_CREATE_RULES.isolationUnavailable,
    ]);
    expect(c.calls).not.toContain('create');
  });
  it('a KVM check that throws counts as no KVM', async () => {
    const c = new ScriptedClient();
    const sb = new E2bSandbox({
      client: c,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: TEST_TEMPLATE.buildID,
      checkKvm: async () => {
        throw new Error('EACCES');
      },
    });
    expect(await refusal(sb.create('r', 's', { proxy }))).toEqual([SANDBOX_CREATE_RULES.isolationUnavailable]);
  });
  it('no proxy: proxy-required, no create call', async () => {
    const c = new ScriptedClient();
    expect(await refusal(make(c).create('r', 's', {}))).toEqual([SANDBOX_CREATE_RULES.proxyRequired]);
    expect(c.calls).not.toContain('create');
  });
  it('a malformed proxy: bad-proxy; the seat listener: seat-listener; no create call', async () => {
    const c = new ScriptedClient();
    expect(
      await refusal(make(c).create('r', 's', { proxy: { url: 'http://proxy.local:3128', caPem: TEST_CA_PEM } })),
    ).toEqual([SANDBOX_CREATE_RULES.badProxy]);
    const seat = new E2bSandbox({
      client: c,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: TEST_TEMPLATE.buildID,
      checkKvm: async () => true,
      seatPort: 3128,
    });
    expect(await refusal(seat.create('r', 's', { proxy }))).toEqual([SANDBOX_CREATE_RULES.seatListener]);
    expect(c.calls).not.toContain('create');
  });
  it('a seat port that is not a TCP port is refused at construction', () => {
    expect(
      () =>
        new E2bSandbox({
          client: new ScriptedClient(),
          templateId: TEST_TEMPLATE.templateID,
          templateDigest: TEST_TEMPLATE.buildID,
          seatPort: 0,
        }),
    ).toThrow(TypeError);
  });
  it('another template build: template-mismatch', async () => {
    const c = new ScriptedClient();
    const sb = new E2bSandbox({
      client: c,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: 'b-other',
      checkKvm: async () => true,
    });
    expect(await refusal(sb.create('r', 's', { proxy }))).toEqual([SANDBOX_CREATE_RULES.templateMismatch]);
    expect(await refusal(make(c).create('r', 's', { proxy, image: 'ubuntu:24.04' }))).toEqual([
      SANDBOX_CREATE_RULES.templateMismatch,
    ]);
    expect(c.calls).not.toContain('create');
  });
  it('every failed check in one refusal', async () => {
    const c = new ScriptedClient();
    const sb = new E2bSandbox({
      client: c,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: 'b-other',
      checkKvm: async () => false,
    });
    expect((await refusal(sb.create('r', 's', {}))).sort()).toEqual(
      [
        SANDBOX_CREATE_RULES.isolationUnavailable,
        SANDBOX_CREATE_RULES.proxyRequired,
        SANDBOX_CREATE_RULES.templateMismatch,
      ].sort(),
    );
  });
  it('template lookup failure: SandboxError transport, no create call (fail closed)', async () => {
    const c = new ScriptedClient();
    c.failTemplates = true;
    await expect(make(c).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
    expect(c.calls).not.toContain('create');
  });
  it('refuses malformed run or step IDs', async () => {
    await expect(make(new ScriptedClient()).create('r/../x', 's', { proxy })).rejects.toBeInstanceOf(SandboxError);
  });
});

describe('control-plane faults', () => {
  it('create HTTP 500: SandboxError transport; nothing left behind', async () => {
    const c = new ScriptedClient();
    c.failCreate = 'status';
    await expect(make(c).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
    expect(c.listed).toEqual([]);
  });
  it('create timed out after the VM was made: found by metadata and killed', async () => {
    const c = new ScriptedClient();
    c.failCreate = 'orphan';
    await expect(make(c).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
    expect(c.killed).toEqual(['iorphan']);
  });
  it('an error message never carries the response, URL or a token', async () => {
    const c = new ScriptedClient();
    c.failCreate = 'status';
    const err = await make(c)
      .create('r', 's', { proxy })
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(err?.message).toBe('sandbox create failed');
  });
  it('destroy: a failure throws and keeps the sandbox for a retry; not-found is success', async () => {
    const c = new ScriptedClient();
    c.failKill = 1;
    const sb = make(c);
    const h = { id: 'i9', runId: 'r', stepId: 's' };
    await expect(sb.destroy(h)).rejects.toMatchObject({ code: 'transport' });
    await sb.destroy(h);
    expect(c.killed).toEqual(['i9']);
  });
  it('list keeps only sandboxes this adapter marked, of the asked run, with well-formed IDs', async () => {
    const c = new ScriptedClient();
    c.listed = [
      { sandboxID: 'i1', templateID: 't', metadata: { asf: 'v1', asfRunId: 'r1', asfStepId: 's1' } },
      { sandboxID: 'i2', templateID: 't', metadata: { asfRunId: 'r1', asfStepId: 's2' } },
      { sandboxID: 'i3', templateID: 't', metadata: { asf: 'v1', asfRunId: 'r2', asfStepId: 's3' } },
      { sandboxID: 'i 4', templateID: 't', metadata: { asf: 'v1', asfRunId: 'r1', asfStepId: 's4' } },
    ];
    expect(await make(c).list('r1')).toEqual([{ id: 'i1', runId: 'r1', stepId: 's1' }]);
    expect((await make(c).list()).map((h) => h.id)).toEqual(['i1', 'i3']);
  });
  it('review m7: the conformance suite owns its own sandboxes; the service never lists (so never reaps) them', async () => {
    const c = new ScriptedClient();
    c.listed = [
      { sandboxID: 'i1', templateID: 't', metadata: { asf: 'v1', asfRunId: 'r1', asfStepId: 's1' } },
      { sandboxID: 'i2', templateID: 't', metadata: { asf: 'conformance', asfRunId: 'r2', asfStepId: 's2' } },
    ];
    const service = make(c);
    const suite = new E2bSandbox({
      client: c,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: TEST_TEMPLATE.buildID,
      checkKvm: async () => true,
      owner: 'conformance',
    });
    expect((await service.list()).map((h) => h.id)).toEqual(['i1']);
    expect((await suite.list()).map((h) => h.id)).toEqual(['i2']);
    expect(c.calls.filter((x) => x.startsWith('list'))).toEqual(['list {"asf":"v1"}', 'list {"asf":"conformance"}']);
    const req = buildCreateRequest({
      templateId: 't',
      lifetimeS: 60,
      runId: 'r',
      stepId: 's',
      proxy: { ip: '10.0.0.5', port: 3128, caPem: TEST_CA_PEM },
      owner: 'conformance',
    });
    expect(req.metadata.asf).toBe('conformance');
    expect(() => new E2bSandbox({ client: c, templateId: 't', templateDigest: 'd', owner: 'x' as never })).toThrow();
  });
  it('delivers vm, egress only through the proxy', () => {
    expect(make(new ScriptedClient()).delivers()).toEqual({ isolation: 'vm', egress: 'package-mirrors' });
  });
});

/** Creates answer from `answers` in order (a status, or a VM once empty); in-VM calls are scripted. */
class HostClient extends ScriptedClient {
  answers: { status: number; reason?: 'lifetime-limit'; leaves?: string }[] = [];
  lockdownExit: number | 'lost' = 0;
  probe = [PROBE_PROXY_OK, PROBE_DONE];
  started: ProcessSpec[] = [];
  failList = false;
  private made = 0;
  override async createSandbox(req: E2bCreateRequest) {
    this.calls.push('create');
    this.created.push(req);
    const a = this.answers.shift();
    const add = (sandboxID: string) =>
      this.listed.push({ sandboxID, templateID: req.templateID, metadata: { ...req.metadata } });
    if (a?.leaves) add(a.leaves);
    if (a && a.status !== 201) throw new E2bApiError(a.status, 'create sandbox', a.reason);
    this.made += 1;
    const sandboxID = `vm${this.made}`;
    add(sandboxID);
    return { sandboxID, templateID: req.templateID, envdAccessToken: 'tok', domain: null, envdVersion: null };
  }
  override async listSandboxes(md: Record<string, string>) {
    if (this.failList) throw new E2bApiError(500, 'list sandboxes');
    return super.listSandboxes(md);
  }
  override async *startProcess(_c: unknown, s: ProcessSpec): AsyncIterable<ProcessEvent> {
    this.started.push(s);
    const lockdown = s.cmd === LOCKDOWN_BIN;
    if (lockdown && this.lockdownExit === 'lost') throw new E2bApiError(0, 'process stream');
    yield { type: 'start', pid: 7 };
    if (s.args.includes('/bin/bash')) yield { type: 'stdout', data: Buffer.from(`${this.probe.join('\n')}\n`) };
    const exitCode = lockdown ? (this.lockdownExit as number) : 0;
    yield { type: 'end', exitCode, exited: true, status: '' };
  }
}
const onHost = (client: HostClient, capacityWaitMs = 4_000) =>
  new E2bSandbox({
    client,
    templateId: TEST_TEMPLATE.templateID,
    templateDigest: TEST_TEMPLATE.buildID,
    checkKvm: async () => true,
    capacityWaitMs,
  });
const creates = (c: HostClient) => c.calls.filter((x) => x === 'create').length;

describe('no room for a microVM yet (E2B answers 503)', () => {
  it('asks again until there is room; what an earlier try left is killed; one microVM is left', async () => {
    const c = new HostClient();
    c.answers = [{ status: 503, leaves: 'half1' }, { status: 503 }, { status: 201, leaves: 'half2' }];
    const h = await onHost(c).create('r', 's', { proxy });
    expect(creates(c)).toBe(3);
    expect(c.killed).toEqual(['half1', 'half2']);
    expect(c.listed.map((s) => s.sandboxID)).toEqual([h.id]);
  });
  it('stops at its time limit, with nothing left', async () => {
    const c = new HostClient();
    c.answers = Array.from({ length: 50 }, () => ({ status: 503 }));
    const t0 = Date.now();
    await expect(onHost(c, 1_500).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(creates(c)).toBe(2);
    expect(c.listed).toEqual([]);
  });
  it('asks no more when it cannot see that the step holds no microVM', async () => {
    for (const break_ of [(c: HostClient) => (c.failList = true), (c: HostClient) => (c.failKill = 1)]) {
      const c = new HostClient();
      c.answers = [{ status: 503, leaves: 'half' }];
      break_(c);
      await expect(onHost(c).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
      expect(creates(c)).toBe(1);
    }
  });
  it('no other failure is asked again', async () => {
    for (const status of [0, 400, 429, 500, 502]) {
      const c = new HostClient();
      c.answers = [{ status }];
      await expect(onHost(c).create('r', 's', { proxy })).rejects.toMatchObject({ code: 'transport' });
      expect(creates(c), String(status)).toBe(1);
    }
  });
});

describe('until the lockdown is done the microVM is not a sandbox', () => {
  it('the lockdown is the first command, and the step gets no handle before it, the probe and the folders', async () => {
    const c = new HostClient();
    await onHost(c).create('r', 's', { proxy });
    expect(c.started.map((s) => s.user)).toEqual(['root', 'asf', 'asf']);
    expect(c.started[0]?.cmd).toBe(LOCKDOWN_BIN);
  });
  it.each([
    ['fails', 1],
    ['is lost', 'lost'],
  ] as const)(
    'a lockdown that %s: nothing else runs, the microVM is destroyed, tried again if that fails',
    async (_n, exit) => {
      const c = new HostClient();
      c.lockdownExit = exit;
      c.failKill = 1;
      await expect(onHost(c).create('r', 's', { proxy })).rejects.toBeInstanceOf(SandboxError);
      expect(c.started.length).toBe(1);
      expect(c.killed).toEqual(['vm1']);
      expect(c.listed).toEqual([]);
    },
  );
});

describe('a missing host setting is named (core/README.md §8.2)', () => {
  it('E2B refuses the lifetime: e2b-lifetime-limit, one create', async () => {
    const c = new HostClient();
    c.answers = [{ status: 400, reason: 'lifetime-limit' }];
    expect(await refusal(onHost(c).create('r', 's', { proxy }))).toEqual([E2B_CREATE_RULES.lifetimeLimit]);
    expect(creates(c)).toBe(1);
  });
  it('the proxy does not answer from inside: e2b-proxy-unreachable, destroyed', async () => {
    const c = new HostClient();
    c.probe = [PROBE_DONE];
    expect(await refusal(onHost(c).create('r', 's', { proxy }))).toEqual([E2B_CREATE_RULES.proxyUnreachable]);
    expect(c.listed).toEqual([]);
  });
  it('the lockdown finds a way to root (exit 4): e2b-guest-root, destroyed', async () => {
    const c = new HostClient();
    c.lockdownExit = 4;
    expect(await refusal(onHost(c).create('r', 's', { proxy }))).toEqual([E2B_CREATE_RULES.guestRoot]);
    expect(c.listed).toEqual([]);
  });
});
