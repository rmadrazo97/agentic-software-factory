// V6-0 (plan-v0.6 §5): the v0.6 seams on the fakes. FakeSandbox's new defaults and proxy
// variables, FakeProxy (a proxy that denies everything), the in-sandbox harness host, the seat
// route's shape, candidate A's argv on FakeHarness (inv-51) and fake-claude's tool-call cases.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX_TOOL_IDS, stepOutputJsonSchema } from '@asf/api';
import { afterAll, describe, expect, it } from 'vitest';
import { harnessSeatContract } from '../contract/harness.js';
import { hostPortOf, proxyConnect, rawRequest } from '../contract/net.js';
import { modelRouteContract } from '../contract/small.js';
import { ProxyRefused } from '../errors.js';
import { sandboxHarnessHost } from '../harness-host.js';
import { STEP_DIRS } from '../layout.js';
import { proxyEnvFor } from '../proxy-env.js';
import { EGRESS_PLAN_RULES, SANDBOX_CREATE_RULES } from '../rules.js';
import { readTar, tarFromFiles } from '../tar.js';
import type { EgressPlan, LaunchInput } from '../types.js';
import { FAKE_CLAUDE_HOSTILE_CALLS, FAKE_CLAUDE_TOOL_CALLS } from './fake-claude.js';
import { FakeHarness } from './harness.js';
import { FakeProxy } from './proxy.js';
import { FAKE_SEAT_PASS_THROUGH, fakeSeatRoute } from './route.js';
import { FakeSandbox } from './sandbox.js';

harnessSeatContract('FakeHarness', async () => {
  const harness = new FakeHarness();
  return { harness, cleanup: async () => harness.cleanup() };
});
modelRouteContract('fakeSeatRoute', async () => fakeSeatRoute);

const plan = (runId: string, seat = true): EgressPlan => ({
  runId,
  sandbox: { mirrors: ['registry.npmjs.org'], tunnels: ['codeload.github.com'], open: false, inject: [] },
  seat: seat ? { passThrough: [...FAKE_SEAT_PASS_THROUGH] } : null,
});

describe('rules and errors', () => {
  it('create refusals gain the v0.6 codes', () => {
    expect(SANDBOX_CREATE_RULES).toMatchObject({
      isolationUnavailable: 'isolation-unavailable',
      proxyRequired: 'proxy-required',
      templateMismatch: 'template-mismatch',
      seatListener: 'seat-listener',
      badProxy: 'bad-proxy',
    });
    expect(Object.values(EGRESS_PLAN_RULES)).toContain('injection-off');
    const e = new ProxyRefused([{ rule: EGRESS_PLAN_RULES.missingSecret, message: 'inject[0]' }]);
    expect(e).toMatchObject({ name: 'ProxyRefused', message: 'proxy refused: missing-secret' });
  });
});

describe('FakeSandbox (v0.6 defaults)', () => {
  const sb = new FakeSandbox();
  afterAll(() => sb.cleanup());
  const env = { PATH: '/usr/bin:/bin' };

  it('delivers vm and package-mirrors, and declares a simulated boundary', () => {
    expect(sb.delivers()).toEqual({ isolation: 'vm', egress: 'package-mirrors' });
    expect(sb.boundary).toBe('simulated');
  });
  it("records each create's proxy and adds nothing to the environment; proxyEnvFor is what the service passes", async () => {
    const proxy = { url: 'http://127.0.0.1:7471', caPem: '' };
    const withProxy = await sb.create(randomUUID(), randomUUID(), { proxy });
    const plain = await sb.exec(withProxy, {
      argv: ['/usr/bin/env'],
      env,
      cwdRel: STEP_DIRS.worktree,
      timeoutMs: 10_000,
    });
    expect(plain.stdout.split('\n').filter(Boolean)).toEqual(['PATH=/usr/bin:/bin']);
    const given = await sb.exec(withProxy, {
      argv: ['/usr/bin/env'],
      env: { ...env, ...proxyEnvFor(proxy) },
      cwdRel: STEP_DIRS.worktree,
      timeoutMs: 10_000,
    });
    for (const [k, v] of Object.entries(proxyEnvFor(proxy))) expect(given.stdout).toContain(`${k}=${v}\n`);
    const none = await sb.create(randomUUID(), randomUUID(), {});
    expect(sb.createLog.slice(-2).map((c) => c.proxy)).toEqual([proxy, null]);
    await sb.destroy(withProxy);
    await sb.destroy(none);
  });
});

describe('FakeProxy', () => {
  const p = new FakeProxy();
  afterAll(() => p.cleanup());

  it('starts both listeners, records the secret names only, lists by run, stops idempotently', async () => {
    const h = await p.start(plan('run-a'), { tok: 'secret-value-1' });
    expect(h.seat).not.toBeNull();
    expect(h.sandbox.url).not.toBe(h.seat?.url);
    expect(JSON.stringify(p.starts)).not.toContain('secret-value-1');
    expect(p.starts.at(-1)?.secretNames).toEqual(['tok']);
    expect((await p.list('run-a')).map((x) => x.id)).toEqual([h.id]);
    expect((await p.start(plan('run-b', false), {})).seat).toBeNull();
    await p.stop(h);
    await p.stop(h);
    expect(await p.list('run-a')).toEqual([]);
  });
  it('refuses every request and counts it by host and port', async () => {
    const h = await p.start(plan('run-c'), {});
    const at = hostPortOf(h.sandbox.url);
    const a = await proxyConnect(at, 'codeload.github.com:443');
    a.socket.destroy();
    const b = await proxyConnect(at, 'evil.example.com:22');
    b.socket.destroy();
    const net = await import('node:net');
    const s = net.connect(at);
    await new Promise((r) => s.once('connect', r));
    const r = await rawRequest(s, {
      method: 'POST',
      target: 'http://registry.npmjs.org/x',
      host: 'registry.npmjs.org',
    });
    expect([a.status, b.status, r.status]).toEqual([403, 403, 403]);
    p.addDenial(h, 'evil.example.com', 22, 2);
    expect((await p.denials(h)).sort((x, y) => x.host.localeCompare(y.host))).toEqual([
      { host: 'codeload.github.com', port: 443, count: 1 },
      { host: 'evil.example.com', port: 22, count: 3 },
      { host: 'registry.npmjs.org', port: 80, count: 1 },
    ]);
  });
  it('refuses the next start when told; a crash calls onExit once, a stop never', async () => {
    p.refuseNextStart([{ rule: EGRESS_PLAN_RULES.badPlan, message: 'x' }]);
    await expect(p.start(plan('run-d'), {})).rejects.toBeInstanceOf(ProxyRefused);
    const h = await p.start(plan('run-e'), {});
    let calls = 0;
    p.onExit(h, () => {
      calls += 1;
    });
    await p.crash(h);
    await p.crash(h);
    expect(calls).toBe(1);
    expect(await p.list('run-e')).toEqual([]);
    const g = await p.start(plan('run-f'), {});
    p.onExit(g, () => {
      calls += 1;
    });
    await p.stop(g);
    await p.crash(g);
    expect(calls).toBe(1);
  });
});

describe('sandboxHarnessHost (the v0.5 in-sandbox bridge)', () => {
  const sb = new FakeSandbox();
  afterAll(() => sb.cleanup());

  it('writes the plan files to the harness folder, runs in the worktree, and kill destroys', async () => {
    const h = await sb.create(randomUUID(), randomUUID(), {});
    const host = sandboxHarnessHost(sb, h, { holdsLogin: true });
    expect(host).toMatchObject({ name: 'sandbox', holdsLogin: true });
    const res = await host.exec(
      h.runId,
      h.stepId,
      {
        argv: ['/bin/sh', '-c', 'pwd; cat ../harness/f.txt; cat'],
        env: { PATH: '/usr/bin:/bin' },
        stdin: 'in',
        files: [{ pathRel: 'f.txt', content: 'file', mode: 0o600 }],
      },
      10_000,
    );
    expect(res.stdout).toBe(`${sb.pathOf(h)}/${STEP_DIRS.worktree}\nfilein`);
    await expect(
      host.exec('other', h.stepId, { argv: ['true'], env: {}, stdin: '', files: [] }, 1000),
    ).rejects.toThrow();
    await host.kill(h.runId, h.stepId);
    await host.kill(h.runId, h.stepId);
    expect(await sb.list(h.runId)).toEqual([]);
  });
});

describe('fake-claude: the four sandbox tools (v0.6)', () => {
  // A minimal `factory` MCP server: answers each JSON-RPC call and records the tools called.
  const calls: { name: string; arguments: unknown }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => {
      body += d.toString();
    });
    req.on('end', () => {
      const msg = JSON.parse(body) as { id?: number; method: string; params?: { name: string; arguments: unknown } };
      if (msg.method === 'tools/call' && msg.params) calls.push(msg.params);
      if (msg.id === undefined) return void res.writeHead(202).end();
      const result =
        msg.method === 'initialize'
          ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'f', version: '1' } }
          : { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  const sb = new FakeSandbox();
  const dir = mkdtempSync(join(tmpdir(), 'asf-v06-answers-'));
  afterAll(async () => {
    await sb.cleanup();
    rmSync(dir, { recursive: true, force: true });
    await new Promise<void>((r) => server.close(() => r()));
  });

  async function runBuild(behaviour: 'sandbox-tools' | 'hostile', harnessHost?: 'seat-box') {
    if (!server.listening) await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const answersFile = join(dir, `${randomUUID()}.jsonl`);
    const hs = new FakeHarness({ script: { behaviour, tools: { answersFile } } });
    const input: LaunchInput = {
      kind: 'build',
      modelId: 'm',
      maxTurns: 5,
      mcp: { url, token: 'asfr_abcdefghijklmnopqrstuvwx' },
      outputSchema: stepOutputJsonSchema('build'),
      kitText: 'kit',
      stdinText: 'go',
      ...(harnessHost ? { harnessHost } : {}),
    };
    const plan = hs.launch(input);
    const h = await sb.create(randomUUID(), randomUUID(), {});
    await sb.putFiles(h, tarFromFiles({ 'README.md': 'app\n' }), STEP_DIRS.worktree);
    const res = await sandboxHarnessHost(sb, h, { holdsLogin: false }).exec(h.runId, h.stepId, plan, 20_000);
    const tree = (await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }))).map(
      (e) => e.path,
    );
    const answers = readFileSync(answersFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    await sb.destroy(h);
    hs.cleanup();
    return { result: hs.parseResult(res.stdout), tree, answers };
  }

  it('in the seat box: the default calls go to the factory server; the step writes nothing itself', async () => {
    calls.length = 0;
    const { result, tree, answers } = await runBuild('sandbox-tools', 'seat-box');
    expect(result).toMatchObject({ ok: true, permissionDenials: 0 });
    expect(calls.map((c) => c.name)).toEqual(FAKE_CLAUDE_TOOL_CALLS.map((c) => c.name));
    expect(answers.every((a) => a.ok === true)).toBe(true);
    expect(tree).not.toContain('FAKE_CLAUDE.md');
  });
  it('without the tool IDs (the v0.5 table) every call is a permission denial', async () => {
    calls.length = 0;
    const { result, answers } = await runBuild('sandbox-tools');
    expect(result.permissionDenials).toBe(FAKE_CLAUDE_TOOL_CALLS.length);
    expect(calls).toEqual([]);
    expect(answers.every((a) => a.denied === true)).toBe(true);
    expect(Object.values(SANDBOX_TOOL_IDS)).toHaveLength(4);
  });
  it('hostile: hunts the login and the token through the tools', async () => {
    calls.length = 0;
    await runBuild('hostile', 'seat-box');
    expect(calls).toEqual(FAKE_CLAUDE_HOSTILE_CALLS);
  });
});
