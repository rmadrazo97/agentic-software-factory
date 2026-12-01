// inv-79 (plan-v0.8 3.1; identity 3, 5): two apps, two registered credentials, two canaries, on the
// reference proxy. Each run's plan carries only its own app's credential rules
// (`credentialInjectRules`), and each canary reaches only its own host, method and path prefix; the
// other app's host is not even reachable from the run. The sandbox cannot bring its own header.
// `buildEgressPlan` still refuses every inject rule while `INJECTION_MODE` is `off` (inv-54): the
// plans here are the shape a run would get once ID-1 turns injection on, started directly.
import net from 'node:net';
import { EGRESS_PLAN_RULES, type EgressPlan, INJECTION_MODE, type ProxyHandle } from '@asf/seams';
import { type ContractUpstreams, hostPortOf, type RawResponse, rawRequest, startUpstreams } from '@asf/seams/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeProxy } from './node-proxy.js';
import { buildEgressPlan, type CredentialBinding, credentialInjectRules, planProblems } from './plan.js';

const HTTP_IP = '151.101.0.1';
const HOST_A = 'api.shop-payments.example';
const HOST_B = 'api.blog-mail.example';
// Built by concatenation, so no fixture reads as a secret.
const CANARY_A = ['asf', 'canary', 'app-a', '41c7'].join('-');
const CANARY_B = ['asf', 'canary', 'app-b', '9e02'].join('-');

/** The registry entries of two apps (`DeployConfig.credentials[]`, the fields the proxy binds). */
const SHOP: CredentialBinding = {
  name: 'shop-payments',
  host: HOST_A,
  methods: ['GET', 'POST'],
  pathPrefixes: ['/v1/charges/'],
  header: 'authorization',
};
const BLOG: CredentialBinding = {
  name: 'blog-mail',
  host: HOST_B,
  methods: ['POST'],
  pathPrefixes: ['/v3/send/', '/v3/batch/'],
  header: 'x-api-key',
};

/** What each app's run gets: its own entries only (the service resolves `apps.<app>.credentials`). */
function planFor(runId: string, own: CredentialBinding): EgressPlan {
  return {
    runId,
    sandbox: { mirrors: [], tunnels: [], open: false, inject: credentialInjectRules([own]) },
    seat: null,
  };
}

describe('inv-79: two apps, two credentials, two canaries (NodeProxy)', () => {
  let up: ContractUpstreams;
  let proxy: NodeProxy;
  let a: ProxyHandle;
  let b: ProxyHandle;

  beforeAll(async () => {
    up = await startUpstreams();
    const dns: Record<string, string[]> = { [HOST_A]: [HTTP_IP], [HOST_B]: [HTTP_IP] };
    proxy = new NodeProxy({
      resolve: async (h) => {
        const found = dns[h];
        if (!found) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
        return found;
      },
      dial: (address) => net.connect({ host: '127.0.0.1', port: address === HTTP_IP ? up.http.port : 1 }),
      upstreamTls: false,
    });
    a = await proxy.start(planFor(`creds-a-${process.pid}`, SHOP), { [SHOP.name]: CANARY_A });
    b = await proxy.start(planFor(`creds-b-${process.pid}`, BLOG), { [BLOG.name]: CANARY_B });
  });

  afterAll(async () => {
    for (const h of await proxy.list()) await proxy.stop(h);
    await up.close();
  });

  async function read(
    h: ProxyHandle,
    host: string,
    i: { method: string; path: string; headers?: Record<string, string>; body?: string },
  ): Promise<RawResponse> {
    const socket = net.connect(hostPortOf(h.sandbox.url));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    return rawRequest(socket, { ...i, target: `http://${host}${i.path}`, host });
  }

  const carrying = (canary: string) => up.http.seen.filter((s) => JSON.stringify(s.headers).includes(canary));

  it('the rules are the registry entries, one per path prefix, named by the credential', () => {
    expect(credentialInjectRules([BLOG])).toEqual([
      { host: HOST_B, methods: ['POST'], pathPrefix: '/v3/send/', header: 'x-api-key', secretRef: 'blog-mail' },
      { host: HOST_B, methods: ['POST'], pathPrefix: '/v3/batch/', header: 'x-api-key', secretRef: 'blog-mail' },
    ]);
    expect(planProblems(planFor('creds-x', SHOP))).toEqual([]);
    expect(planProblems(planFor('creds-y', BLOG))).toEqual([]);
  });

  it("each run's canary reaches only its own host, method and path; the other app's host is refused", async () => {
    up.http.seen.length = 0;
    const okA = await read(a, HOST_A, {
      method: 'GET',
      path: '/v1/charges/1',
      headers: { authorization: 'sandbox-own' },
    });
    const okB = await read(b, HOST_B, { method: 'POST', path: '/v3/batch/x', body: '{}' });
    expect(okA.status).toBe(200);
    expect(okB.status).toBe(200);
    const refused = [
      // The other app's host: not in this run's plan at all.
      await read(a, HOST_B, { method: 'POST', path: '/v3/send/x', body: '{}' }),
      await read(b, HOST_A, { method: 'GET', path: '/v1/charges/1' }),
      // Its own host, off the bound method or path.
      await read(a, HOST_A, { method: 'DELETE', path: '/v1/charges/1' }),
      await read(a, HOST_A, { method: 'GET', path: '/v2/charges/1' }),
      await read(a, HOST_A, { method: 'GET', path: '/v1/charges/../../v2/x' }),
      await read(b, HOST_B, { method: 'GET', path: '/v3/send/x' }),
    ];
    for (const r of refused) expect(r.status).not.toBe(200);

    expect(carrying(CANARY_A)).toHaveLength(1);
    expect(carrying(CANARY_A)[0]).toMatchObject({ method: 'GET', url: '/v1/charges/1' });
    expect(carrying(CANARY_A)[0]?.headers.authorization).toBe(CANARY_A);
    expect(carrying(CANARY_B)).toHaveLength(1);
    expect(carrying(CANARY_B)[0]).toMatchObject({ method: 'POST', url: '/v3/batch/x' });
    expect(carrying(CANARY_B)[0]?.headers['x-api-key']).toBe(CANARY_B);
    // Never the other run's canary, never the sandbox's own header.
    for (const s of up.http.seen) {
      const text = JSON.stringify(s.headers);
      expect(text.includes(CANARY_A) && text.includes(CANARY_B)).toBe(false);
      expect(text).not.toContain('sandbox-own');
    }
    for (const r of [okA, okB, ...refused]) {
      expect(r.body).not.toContain(CANARY_A);
      expect(r.body).not.toContain(CANARY_B);
    }
    const visible = JSON.stringify([a, b, await proxy.list(), await proxy.denials(a), await proxy.denials(b)]);
    expect(visible).not.toContain(CANARY_A);
    expect(visible).not.toContain(CANARY_B);
  });

  it("a run cannot start with another app's secret only", async () => {
    const plan = planFor(`creds-c-${process.pid}`, SHOP);
    const err = await proxy.start(plan, { [BLOG.name]: CANARY_B }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'ProxyRefused' });
    expect((err as { refusals: { rule: string }[] }).refusals.map((r) => r.rule)).toContain(
      EGRESS_PLAN_RULES.missingSecret,
    );
    expect(String((err as Error).message)).not.toContain(CANARY_B);
    expect(await proxy.list(plan.runId)).toEqual([]);
  });

  it('the builder still refuses every credential rule while injection is off (inv-54)', () => {
    expect(INJECTION_MODE).toBe('off');
    const built = buildEgressPlan({
      runId: 'creds-d',
      egress: 'package-mirrors',
      allowHosts: [HOST_A],
      mirrors: [],
      seat: null,
      inject: credentialInjectRules([SHOP]),
    });
    expect(Array.isArray(built)).toBe(true);
    expect((built as { rule: string }[]).map((r) => r.rule)).toContain(EGRESS_PLAN_RULES.injectionOff);
  });
});
