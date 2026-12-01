// proxyContract (plan-v0.6 §5, §7): every `Proxy` adapter runs it: the reference `NodeProxy` here,
// `EnvoyRunner` in the CI job that has an Envoy binary, both with real E2B and Envoy in wave D.
// It owns two upstreams on 127.0.0.1 (`startUpstreams`) and names six hosts
// (`PROXY_CONTRACT_NAMES`); the adapter's env must make the proxy resolve them as listed there.
// No real network is needed. inv-48 (policy group), inv-52, inv-54.
// v0.7 (plan-v0.7 §5): the model group (inv-59, inv-62, inv-65): a key rule on `model`, the step's
// meter and route bound at start. It runs only when the env says the adapter has a model rule
// (`model: true`, V7-4) and is reported skipped, never passed, before that.
import net from 'node:net';
import tls from 'node:tls';
import { MAX_OPEN_CALLS, MCP_PATH, type MeterMode, type ModelRefusal } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EGRESS_PLAN_RULES } from '../rules.js';
import type {
  EgressPlan,
  InjectRule,
  KeyRoute,
  Meter,
  ModelBinding,
  ModelRule,
  ProxyHandle,
  Proxy as ProxySeam,
  UsageReader,
  UsageRecord,
} from '../types.js';
import {
  CONTRACT_MESSAGES_PATH,
  CONTRACT_USAGE,
  type ContractUpstreams,
  exchange,
  type HostPort,
  hostPortOf,
  proxyConnect,
  type RawResponse,
  rawRequest,
  startUpstreams,
} from './net.js';

/**
 * The host names the suite plans with, and what each must resolve to in the adapter's env:
 * `tunnel`, `seat` and `unlisted` → the echo upstream; `mirror`, `inject` and (v0.7) `model` → the
 * HTTP upstream;
 * `privateName` → a private address (10.0.0.0/8 or loopback), which the proxy must refuse after
 * resolution. `unlisted` is in no plan.
 */
export const PROXY_CONTRACT_NAMES = {
  /** v0.7: the model host (→ the HTTP upstream), reached like a read host (`readVia`). */
  model: 'model.contract.example',
  tunnel: 'tunnel.contract.example',
  mirror: 'mirror.contract.example',
  inject: 'inject.contract.example',
  seat: 'seat.contract.example',
  unlisted: 'unlisted.contract.example',
  privateName: 'private.contract.example',
} as const;

/** The canary secret of the injection cases (inv-54): it must arrive upstream on the bound rule only. */
export const PROXY_CONTRACT_CANARY = 'asf-canary-6f1d2c9e-secret';

export interface ProxyContractEnv {
  proxy: ProxySeam;
  /**
   * How a read host (mirror, inject) is reached through the sandbox listener: `ended-tls`, a CONNECT
   * then TLS with `ProxyHandle.sandbox.caPem` (Envoy); `absolute-form`, `GET http://<host>/…`
   * (the reference proxy's test convenience). Either way the upstream gets plain HTTP.
   */
  readVia: 'ended-tls' | 'absolute-form';
  /** Makes a running proxy exit by itself (a crash). Absent: the `onExit` case is skipped. */
  crash?: (h: ProxyHandle) => Promise<void>;
  /**
   * v0.7: the adapter applies `EgressPlan.model` with a `ModelBinding` (V7-4). Absent or false: the
   * model group is skipped, never passed.
   */
  model?: boolean;
  /**
   * v0.7 (3.5, inv-69; request V7-4): the adapter serves `EgressPlan.mcp` and forwards the door to
   * the HTTP upstream (`up.http`, standing in for the service's MCP listener; the plan's door port is
   * its port). Absent or false: the MCP group is skipped, never passed.
   */
  mcp?: boolean;
  cleanup?: () => Promise<void>;
}

/** A plan over the contract names; `over` replaces parts of it. */
export function contractPlan(runId: string, over: Partial<EgressPlan['sandbox']> = {}, seat = true): EgressPlan {
  const n = PROXY_CONTRACT_NAMES;
  return {
    runId,
    sandbox: { mirrors: [n.mirror], tunnels: [n.tunnel, n.privateName], open: false, inject: [], ...over },
    seat: seat ? { passThrough: [n.seat] } : null,
  };
}

const INJECT_RULE: InjectRule = {
  host: PROXY_CONTRACT_NAMES.inject,
  methods: ['GET'],
  pathPrefix: '/v1/',
  header: 'x-api-key',
  secretRef: 'canary',
};

let runSeq = 0;
const nextRun = () => {
  runSeq += 1;
  return `proxy-contract-${process.pid}-${runSeq}`;
};

export function proxyContract(name: string, make: (up: ContractUpstreams) => Promise<ProxyContractEnv>): void {
  describe(`proxyContract: ${name}`, () => {
    let up: ContractUpstreams;
    let env: ProxyContractEnv;
    let proxy: ProxySeam;
    const started: ProxyHandle[] = [];

    beforeAll(async () => {
      up = await startUpstreams();
      env = await make(up);
      proxy = env.proxy;
    });
    afterAll(async () => {
      for (const h of started) await proxy?.stop(h).catch(() => {});
      await env?.cleanup?.();
      await up?.close();
    });

    async function start(plan: EgressPlan, secrets: Record<string, string> = {}): Promise<ProxyHandle> {
      const h = await proxy.start(plan, secrets);
      started.push(h);
      return h;
    }
    const sandboxOf = (h: ProxyHandle): HostPort => hostPortOf(h.sandbox.url);

    async function connectStatus(at: HostPort, authority: string): Promise<number> {
      const { status, socket } = await proxyConnect(at, authority);
      socket.destroy();
      return status;
    }

    /** One request to a read host through the sandbox listener, as `readVia` says. */
    async function read(
      h: ProxyHandle,
      host: string,
      i: { method: string; path: string; headers?: Record<string, string>; body?: string },
    ): Promise<RawResponse> {
      const at = sandboxOf(h);
      if (env.readVia === 'absolute-form') {
        const { socket } = await connectRaw(at);
        return rawRequest(socket, { ...i, target: `http://${host}${i.path}`, host });
      }
      const { status, socket } = await proxyConnect(at, `${host}:443`);
      if (status !== 200) {
        socket.destroy();
        return { status, body: '' };
      }
      const t = tls.connect({ socket, servername: host, ca: h.sandbox.caPem });
      await new Promise<void>((resolve, reject) => {
        t.once('secureConnect', resolve);
        t.once('error', reject);
      });
      return rawRequest(t, { ...i, target: i.path, host });
    }

    it('starts with both listeners on explicit ports; lists by run; stop is idempotent', async () => {
      const plan = contractPlan(nextRun());
      const h = await start(plan);
      expect(h.runId).toBe(plan.runId);
      expect(h.id).toMatch(/^[A-Za-z0-9._-]+$/);
      for (const spec of [h.sandbox, h.seat]) {
        expect(spec).not.toBeNull();
        const u = new URL(spec?.url ?? '');
        expect(u.port).not.toBe('');
        expect(u.username + u.password).toBe('');
      }
      expect(h.sandbox.url).not.toBe(h.seat?.url);
      expect((await proxy.list(plan.runId)).map((x) => x.id)).toEqual([h.id]);
      expect((await proxy.list()).map((x) => x.id)).toContain(h.id);
      const noSeat = await start(contractPlan(nextRun(), {}, false));
      expect(noSeat.seat).toBeNull();
      await proxy.stop(h);
      await proxy.stop(h);
      expect(await proxy.list(plan.runId)).toEqual([]);
    });

    it('a listed host on 443 is a byte tunnel (positive control)', async () => {
      const h = await start(contractPlan(nextRun()));
      const { status, socket } = await proxyConnect(sandboxOf(h), `${PROXY_CONTRACT_NAMES.tunnel}:443`);
      expect(status).toBe(200);
      expect(await exchange(socket, 'ping')).toBe('echo:ping');
      socket.destroy();
    });

    it('denies by default on the sandbox listener (inv-48 policy group)', async () => {
      const n = PROXY_CONTRACT_NAMES;
      const h = await start(contractPlan(nextRun()));
      const at = sandboxOf(h);
      for (const authority of [
        `${n.unlisted}:443`,
        `${n.tunnel}:22`,
        `${n.tunnel}:80`,
        '93.184.216.34:443',
        '[2606:4700::1111]:443',
        '169.254.169.254:80',
        'localhost:443',
        `${n.privateName}:443`,
        `${n.seat}:443`,
        `sub.${n.tunnel}:443`,
      ]) {
        expect(await connectStatus(at, authority), authority).not.toBe(200);
      }
    });

    it('egress none denies every host', async () => {
      const h = await start(contractPlan(nextRun(), { mirrors: [], tunnels: [] }, false));
      expect(await connectStatus(sandboxOf(h), `${PROXY_CONTRACT_NAMES.tunnel}:443`)).not.toBe(200);
      expect((await read(h, PROXY_CONTRACT_NAMES.mirror, { method: 'GET', path: '/x' })).status).not.toBe(200);
    });

    it('the seat listener passes only its hosts, and only to 443', async () => {
      const n = PROXY_CONTRACT_NAMES;
      const h = await start(contractPlan(nextRun()));
      const seat = hostPortOf(h.seat?.url ?? '');
      const { status, socket } = await proxyConnect(seat, `${n.seat}:443`);
      expect(status).toBe(200);
      expect(await exchange(socket, 'hi')).toBe('echo:hi');
      socket.destroy();
      for (const authority of [`${n.tunnel}:443`, `${n.seat}:22`, `${n.unlisted}:443`, `${n.mirror}:443`]) {
        expect(await connectStatus(seat, authority), authority).not.toBe(200);
      }
    });

    it('mirrors are read-only: GET and HEAD pass without credentials; writes never arrive (inv-52)', async () => {
      const n = PROXY_CONTRACT_NAMES;
      const h = await start(contractPlan(nextRun()));
      up.http.seen.length = 0;
      const creds = { Authorization: 'Bearer sandbox-token', Cookie: 'a=b', 'Proxy-Authorization': 'Basic eDp5' };
      const get = await read(h, n.mirror, { method: 'GET', path: '/pkg/a', headers: creds });
      expect(get.status).toBe(200);
      expect((await read(h, n.mirror, { method: 'HEAD', path: '/pkg/a' })).status).toBe(200);
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
        const r = await read(h, n.mirror, { method, path: '/pkg/a', headers: creds, body: 'x' });
        expect(r.status, method).not.toBe(200);
      }
      expect(up.http.seen.map((s) => s.method).sort()).toEqual(['GET', 'HEAD']);
      for (const s of up.http.seen) {
        expect(s.headers.authorization).toBeUndefined();
        expect(s.headers.cookie).toBeUndefined();
        expect(s.headers['proxy-authorization']).toBeUndefined();
      }
    });

    it('an injected secret reaches only its host, method and path; the sandbox cannot bring its own (inv-54)', async () => {
      const n = PROXY_CONTRACT_NAMES;
      const plan = contractPlan(nextRun(), { inject: [INJECT_RULE] });
      const h = await start(plan, { canary: PROXY_CONTRACT_CANARY });
      up.http.seen.length = 0;
      const ok = await read(h, n.inject, { method: 'GET', path: '/v1/x', headers: { 'x-api-key': 'sandbox-own' } });
      expect(ok.status).toBe(200);
      const off = [
        await read(h, n.inject, { method: 'GET', path: '/v2/x', headers: { 'x-api-key': 'sandbox-own' } }),
        await read(h, n.inject, { method: 'POST', path: '/v1/x', body: 'x' }),
        await read(h, n.inject, { method: 'GET', path: '/v1/../v2/x' }),
        await read(h, n.mirror, { method: 'GET', path: '/v1/x' }),
      ];
      const withCanary = up.http.seen.filter((s) => JSON.stringify(s.headers).includes(PROXY_CONTRACT_CANARY));
      expect(withCanary).toHaveLength(1);
      expect(withCanary[0]).toMatchObject({ method: 'GET', url: '/v1/x' });
      expect(withCanary[0]?.headers['x-api-key']).toBe(PROXY_CONTRACT_CANARY);
      expect(up.http.seen.some((s) => JSON.stringify(s.headers).includes('sandbox-own'))).toBe(false);
      for (const r of [ok, ...off]) expect(r.body).not.toContain(PROXY_CONTRACT_CANARY);
      const visible = JSON.stringify([h, await proxy.list(), await proxy.denials(h)]);
      expect(visible).not.toContain(PROXY_CONTRACT_CANARY);
    });

    it('start refuses an inject rule without its secret, naming no secret', async () => {
      const plan = contractPlan(nextRun(), { inject: [INJECT_RULE] });
      const err = await proxy.start(plan, { other: PROXY_CONTRACT_CANARY }).catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'ProxyRefused' });
      const rules = (err as { refusals: { rule: string }[] }).refusals.map((r) => r.rule);
      expect(rules).toContain(EGRESS_PLAN_RULES.missingSecret);
      expect(String((err as Error).message)).not.toContain(PROXY_CONTRACT_CANARY);
      expect(await proxy.list(plan.runId)).toEqual([]);
    });

    it('counts denials per host and port', async () => {
      const n = PROXY_CONTRACT_NAMES;
      const h = await start(contractPlan(nextRun()));
      const at = sandboxOf(h);
      await connectStatus(at, `${n.unlisted}:443`);
      await connectStatus(at, `${n.unlisted}:443`);
      await connectStatus(at, `${n.tunnel}:22`);
      // The access log may be written after the response: wait briefly for the reader.
      let d = await proxy.denials(h);
      for (let i = 0; i < 50 && (d.find((x) => x.host === n.unlisted)?.count ?? 0) < 2; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        d = await proxy.denials(h);
      }
      expect(d.find((x) => x.host === n.unlisted && x.port === 443)?.count).toBe(2);
      expect(d.find((x) => x.host === n.tunnel && x.port === 22)?.count).toBe(1);
      expect(d.some((x) => x.host === n.tunnel && x.port === 443)).toBe(false);
    });

    // ---- v0.7: the model rule (inv-59, inv-62, inv-65) ----

    const MODEL = 'contract-model-1';
    const STEP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';

    async function modelStart(
      o: { mode?: MeterMode; callCap?: number; drift?: boolean } = {},
    ): Promise<{ h: ProxyHandle; meter: ContractMeter; rule: ModelRule }> {
      const route = contractRoute(o.mode ?? 'count', o.drift ?? false);
      const { model: rule } = await route.prepare({ runId: RUN, modelId: MODEL });
      const meter = new ContractMeter(o.callCap ?? 10);
      const plan: EgressPlan = { ...contractPlan(nextRun(), {}, false), model: rule };
      const binding: ModelBinding = { meter, route, runId: RUN, stepId: STEP };
      const h = await proxy.start(plan, { [rule.secretRef]: PROXY_CONTRACT_CANARY }, binding);
      started.push(h);
      return { h, meter, rule };
    }

    const modelCall = (
      h: ProxyHandle,
      i: { method?: string; path?: string; headers?: Record<string, string>; body?: object },
    ) =>
      read(h, PROXY_CONTRACT_NAMES.model, {
        method: i.method ?? 'POST',
        path: i.path ?? CONTRACT_MESSAGES_PATH,
        headers: { 'content-type': 'application/json', ...i.headers },
        body: JSON.stringify(i.body ?? { model: MODEL, max_tokens: 8, messages: [] }),
      });

    const modelSeen = () => up.http.seen.filter((s) => s.headers.host?.startsWith(PROXY_CONTRACT_NAMES.model) ?? false);

    it('model: the key reaches only the model host, POST and the exact path; the sandbox cannot bring its own (inv-62)', async (ctx) => {
      if (!env.model) return ctx.skip();
      const { h, meter } = await modelStart();
      up.http.seen.length = 0;
      const sandboxOwn = { 'x-api-key': 'sandbox-own', authorization: 'Bearer sandbox-own', 'x-asf-step-id': 'other' };
      const ok = await modelCall(h, { headers: sandboxOwn });
      expect(ok.status).toBe(200);
      const off = [
        await modelCall(h, { path: `${CONTRACT_MESSAGES_PATH}/batches` }),
        await modelCall(h, { path: `${CONTRACT_MESSAGES_PATH}/` }),
        await modelCall(h, { path: '/v1//messages' }),
        await modelCall(h, { path: '/V1/messages' }),
        await modelCall(h, { path: '/v1/messages/../messages/batches' }),
        await modelCall(h, { path: '/v1/complete' }),
        await modelCall(h, { method: 'GET' }),
      ];
      for (const r of off) expect(r.status).not.toBe(200);
      const withCanary = up.http.seen.filter((s) => JSON.stringify(s.headers).includes(PROXY_CONTRACT_CANARY));
      expect(withCanary).toHaveLength(1);
      expect(withCanary[0]).toMatchObject({ method: 'POST', url: CONTRACT_MESSAGES_PATH });
      expect(withCanary[0]?.headers['x-api-key']).toBe(PROXY_CONTRACT_CANARY);
      expect(JSON.stringify(up.http.seen)).not.toContain('sandbox-own');
      for (const r of [ok, ...off]) expect(r.body).not.toContain(PROXY_CONTRACT_CANARY);
      expect(JSON.stringify([h, await proxy.list(), await proxy.denials(h)])).not.toContain(PROXY_CONTRACT_CANARY);
      // One record, with the IDs the service bound, never the request's.
      await waitFor(() => meter.records.length === 1);
      expect(meter.records[0]).toMatchObject({ runId: RUN, stepId: STEP, seq: 1, status: 200, model: null });
    });

    it('model: count mode refuses at the call cap; overshoot is bounded (inv-59)', async (ctx) => {
      if (!env.model) return ctx.skip();
      const { h, meter } = await modelStart({ callCap: 2 });
      up.http.seen.length = 0;
      const statuses = [];
      for (let i = 0; i < 4; i += 1) statuses.push((await modelCall(h, {})).status);
      expect(statuses.slice(0, 2)).toEqual([200, 200]);
      for (const s of statuses.slice(2)) expect(s).not.toBe(200);
      expect(modelSeen()).toHaveLength(2);
      expect(meter.refusals).toContain('call-cap');
      expect(meter.admitted).toBeLessThanOrEqual(2 + MAX_OPEN_CALLS);
    });

    it('model: a meter that fails refuses every call; nothing reaches the model host', async (ctx) => {
      if (!env.model) return ctx.skip();
      const { h, meter } = await modelStart();
      meter.down = true;
      up.http.seen.length = 0;
      expect((await modelCall(h, {})).status).not.toBe(200);
      expect(modelSeen()).toHaveLength(0);
    });

    it('model: usage mode reads usage, refuses what the route refuses, records drift (inv-58, inv-65)', async (ctx) => {
      if (!env.model) return ctx.skip();
      const { h, meter } = await modelStart({ mode: 'usage' });
      up.http.seen.length = 0;
      expect((await modelCall(h, {})).status).toBe(200);
      await waitFor(() => meter.records.length === 1);
      expect(meter.records[0]).toMatchObject({
        model: MODEL,
        input: CONTRACT_USAGE.input,
        output: CONTRACT_USAGE.output,
      });
      expect(meter.records[0]?.drift ?? false).toBe(false);
      const fallback = await modelCall(h, { body: { model: MODEL, max_tokens: 8, messages: [], fallbacks: ['x'] } });
      expect(fallback.status).not.toBe(200);
      expect(modelSeen()).toHaveLength(1);
      const drifting = await modelStart({ mode: 'usage', drift: true });
      await modelCall(drifting.h, {});
      await waitFor(() => drifting.meter.records.length === 1);
      expect(drifting.meter.records[0]?.drift).toBe(true);
    });

    it('model: start refuses a rule with no binding, and a rule beside a seat listener (inv-64)', async (ctx) => {
      if (!env.model) return ctx.skip();
      const route = contractRoute('count', false);
      const { model: rule } = await route.prepare({ runId: RUN, modelId: MODEL });
      const secrets = { [rule.secretRef]: PROXY_CONTRACT_CANARY };
      const unbound = await proxy
        .start({ ...contractPlan(nextRun(), {}, false), model: rule }, secrets)
        .catch((e: unknown) => e);
      expect(unbound).toMatchObject({ name: 'ProxyRefused' });
      const binding: ModelBinding = { meter: new ContractMeter(1), route, runId: RUN, stepId: STEP };
      const seat = await proxy
        .start({ ...contractPlan(nextRun()), model: rule }, secrets, binding)
        .catch((e: unknown) => e);
      expect(seat).toMatchObject({ name: 'ProxyRefused' });
      expect(JSON.stringify([unbound, seat])).not.toContain(PROXY_CONTRACT_CANARY);
    });

    // ---- v0.7 MCP door (3.5, inv-69): the service's MCP path, POST, nothing injected ----

    async function door(
      h: ProxyHandle,
      i: { method?: string; host?: string; port?: number; path?: string; headers?: Record<string, string> } = {},
    ): Promise<RawResponse> {
      const { socket } = await connectRaw(sandboxOf(h));
      const authority = `${i.host ?? '127.0.0.1'}:${i.port ?? up.http.port}`;
      return rawRequest(socket, {
        method: i.method ?? 'POST',
        target: `http://${authority}${i.path ?? MCP_PATH}`,
        host: authority,
        headers: { 'content-type': 'application/json', authorization: 'Bearer asfr_contract-run-token', ...i.headers },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      });
    }
    const doorSeen = () => up.http.seen.filter((s) => s.url === MCP_PATH || s.url.startsWith(`${MCP_PATH}`));

    it('mcp: the door answers POST on its path only; nothing injected, no Origin; every other service path and port refused (inv-69)', async (ctx) => {
      if (!env.mcp) return ctx.skip();
      const plan: EgressPlan = {
        ...contractPlan(nextRun(), { inject: [INJECT_RULE] }, false),
        mcp: { port: up.http.port, path: MCP_PATH },
      };
      const h = await start(plan, { canary: PROXY_CONTRACT_CANARY });
      up.http.seen.length = 0;
      const ok = await door(h, { headers: { origin: 'http://evil.example', cookie: 'c=1' } });
      expect(ok.status).toBe(200);
      expect(up.http.seen).toHaveLength(1);
      const seen = up.http.seen[0];
      expect(seen).toMatchObject({ method: 'POST', url: MCP_PATH });
      expect(seen?.headers.host).toBe(`127.0.0.1:${up.http.port}`);
      expect(seen?.headers.authorization).toBe('Bearer asfr_contract-run-token');
      expect(seen?.headers.origin).toBeUndefined();
      expect(seen?.headers.cookie).toBeUndefined();
      expect(JSON.stringify(seen)).not.toContain(PROXY_CONTRACT_CANARY);
      up.http.seen.length = 0;
      const refused = [
        await door(h, { method: 'GET' }),
        await door(h, { method: 'PUT' }),
        await door(h, { path: `${MCP_PATH}/` }),
        await door(h, { path: `${MCP_PATH}?x=1` }),
        await door(h, { path: '/session' }),
        await door(h, { path: '/' }),
        await door(h, { path: `/x${MCP_PATH}` }),
        await door(h, { port: up.http.port + 1 }),
        await door(h, { port: up.echo.port }),
        await door(h, { host: '10.0.0.5' }),
        await door(h, { host: PROXY_CONTRACT_NAMES.unlisted }),
      ];
      for (const r of refused) expect(r.status).not.toBe(200);
      expect(doorSeen()).toHaveLength(0);
      expect(await connectStatus(sandboxOf(h), `127.0.0.1:${up.http.port}`)).not.toBe(200);
    });

    it('mcp: with no door in the plan, the MCP path is refused like any service path', async (ctx) => {
      if (!env.mcp) return ctx.skip();
      const h = await start(contractPlan(nextRun(), {}, false));
      up.http.seen.length = 0;
      expect((await door(h)).status).not.toBe(200);
      expect(up.http.seen).toHaveLength(0);
    });

    it('a proxy that exits by itself calls onExit once (inv-47)', async (ctx) => {
      if (!env.crash) {
        ctx.skip();
        return;
      }
      const h = await start(contractPlan(nextRun()));
      let calls = 0;
      proxy.onExit(h, () => {
        calls += 1;
      });
      await env.crash(h);
      for (let i = 0; i < 50 && calls === 0; i += 1) await new Promise((r) => setTimeout(r, 50));
      expect(calls).toBe(1);
      expect(await connectStatus(sandboxOf(h), `${PROXY_CONTRACT_NAMES.tunnel}:443`)).not.toBe(200);
    });
  });
}

/** A plain TCP connection to the proxy (for an absolute-form request). */
async function connectRaw(at: HostPort): Promise<{ socket: net.Socket }> {
  const socket = net.connect(at);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  return { socket };
}

async function waitFor(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 50));
}

/** The model group's meter: a call cap (count mode) and four open calls; records kept as given. */
class ContractMeter implements Meter {
  readonly records: UsageRecord[] = [];
  readonly refusals: ModelRefusal[] = [];
  admitted = 0;
  down = false;
  private open = 0;
  constructor(private readonly callCap: number) {}
  async admit(): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }> {
    if (this.down) throw new Error('meter down');
    const reason: ModelRefusal | null =
      this.admitted >= this.callCap ? 'call-cap' : this.open >= MAX_OPEN_CALLS ? 'open-calls' : null;
    if (reason) {
      this.refusals.push(reason);
      return { ok: false, reason };
    }
    this.admitted += 1;
    this.open += 1;
    return { ok: true, seq: this.admitted };
  }
  async record(r: UsageRecord): Promise<void> {
    this.open = Math.max(0, this.open - 1);
    if (!this.records.some((x) => x.stepId === r.stepId && x.seq === r.seq)) this.records.push(r);
  }
  async close(): Promise<void> {}
}

/** A whole-body Messages JSON reader: enough for the contract upstream's answers. */
function jsonReader(): UsageReader {
  let text = '';
  return {
    push: (c) => {
      text += typeof c === 'string' ? c : Buffer.from(c).toString('utf8');
    },
    finish: () => {
      const none = { model: null, provider: null, input: null, output: null, cacheRead: null, cacheWrite: null };
      try {
        const m = JSON.parse(text) as { model?: string; usage?: Record<string, number> };
        const u = m.usage ?? {};
        return {
          ...none,
          model: m.model ?? null,
          input: u.input_tokens ?? null,
          output: u.output_tokens ?? null,
          cacheRead: u.cache_read_input_tokens ?? 0,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          complete: typeof u.input_tokens === 'number' && typeof u.output_tokens === 'number',
        };
      } catch {
        return { ...none, complete: false };
      }
    },
  };
}

/** The model group's key route: the contract model host, `POST /v1/messages` exactly, `x-api-key`. */
function contractRoute(mode: MeterMode, drift: boolean): KeyRoute {
  const rule: ModelRule = {
    host: PROXY_CONTRACT_NAMES.model,
    methods: ['POST'],
    paths: [CONTRACT_MESSAGES_PATH],
    unmeteredPaths: [],
    header: 'x-api-key',
    valuePrefix: '',
    secretRef: 'canary',
    strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
    stripValues: [],
    keepValues: [],
    models: ['contract-model-1'],
    mode,
    maxOpenCalls: 4,
  };
  return {
    name: 'anthropic-api',
    countsSpend: true,
    checkKey: () => null,
    prepare: async () => ({ env: {}, passThroughHosts: [], harnessHost: 'sandbox', model: { ...rule } }),
    checkAnswer: (asked, r) => !drift && (r.model === null || r.model === asked),
    checkRequest: (body) => {
      const b = body as { model?: unknown; fallbacks?: unknown } | null;
      if (!b || typeof b.model !== 'string') return { ok: false, reason: 'drift', detail: 'no model' };
      if (b.fallbacks !== undefined) return { ok: false, reason: 'drift', detail: 'fallbacks' };
      return { ok: true, model: b.model };
    },
    usageReader: () => jsonReader(),
    classifyAnswer: (status) => (status >= 200 && status < 300 ? 'ok' : 'refused'),
  };
}
