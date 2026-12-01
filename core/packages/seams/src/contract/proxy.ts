// proxyContract (plan-v0.6 §5, §7): every `Proxy` adapter runs it: the reference `NodeProxy` here,
// `EnvoyRunner` in the CI job that has an Envoy binary, both with real E2B and Envoy in wave D.
// It owns two upstreams on 127.0.0.1 (`startUpstreams`) and names six hosts
// (`PROXY_CONTRACT_NAMES`); the adapter's env must make the proxy resolve them as listed there.
// No real network is needed. inv-48 (policy group), inv-52, inv-54.
import net from 'node:net';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EGRESS_PLAN_RULES } from '../rules.js';
import type { EgressPlan, InjectRule, ProxyHandle, Proxy as ProxySeam } from '../types.js';
import {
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
 * `tunnel`, `seat` and `unlisted` → the echo upstream; `mirror` and `inject` → the HTTP upstream;
 * `privateName` → a private address (10.0.0.0/8 or loopback), which the proxy must refuse after
 * resolution. `unlisted` is in no plan.
 */
export const PROXY_CONTRACT_NAMES = {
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
