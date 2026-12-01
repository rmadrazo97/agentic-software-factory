// The reference proxy over real sockets: default deny, host allow-listing, read-only mirrors,
// injection bound to its rule (inv-48 policy group, inv-52, inv-54). No real network: names
// resolve through a table and public test addresses are dialled to local servers.
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { type EgressPlan, type ProxyHandle, ProxyRefused } from '@asf/seams';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeSandboxCa } from './ca.js';
import { NodeProxy, type NodeProxyOptions, normalisePath } from './node-proxy.js';
import { buildEgressPlan, type EgressPlanInput, isEgressPlan } from './plan.js';
import { ACCESS_LOG_FIELDS, DENY_BODY } from './schema.js';

const ECHO_IP = '93.184.216.34';
const HTTP_IP = '151.101.0.1';
const API_IP = '140.82.112.3';

const DNS: Record<string, string[]> = {
  'codeload.github.com': [ECHO_IP],
  'anything.example': [ECHO_IP],
  'api.anthropic.com': [ECHO_IP],
  'registry.npmjs.org': [HTTP_IP],
  'api.github.com': [API_IP],
  'private.example.com': ['10.0.0.5'],
  'meta.example.com': ['169.254.169.254'],
  'loop.example.com': ['127.0.0.1'],
  'mixed.example.com': [ECHO_IP, '127.0.0.1'],
  'six.example.com': ['2606:4700::1111'],
};

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let echo: net.Server;
let upstreamHttp: http.Server;
const seen: Seen[] = [];
const dials: string[] = [];
const ports: Record<string, number> = {};

beforeAll(async () => {
  echo = net.createServer((s) => s.on('data', (d) => s.write(`echo:${d.toString()}`)));
  upstreamHttp = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => {
      body += d.toString();
    });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/plain', 'x-upstream': 'yes' }).end(`ok ${req.method} ${req.url}`);
    });
  });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => upstreamHttp.listen(0, '127.0.0.1', r));
  ports[ECHO_IP] = (echo.address() as AddressInfo).port;
  ports[HTTP_IP] = (upstreamHttp.address() as AddressInfo).port;
  ports[API_IP] = ports[HTTP_IP];
});
afterAll(async () => {
  await new Promise<void>((r) => echo.close(() => r()));
  await new Promise<void>((r) => upstreamHttp.close(() => r()));
});

function options(extra: Partial<NodeProxyOptions> = {}): NodeProxyOptions {
  return {
    resolve: async (h) => {
      const a = DNS[h];
      if (!a) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      return a;
    },
    dial: (address, port) => {
      dials.push(`${address}:${port}`);
      const local = ports[address];
      // An address the test did not map is a test bug: dial a closed port so it fails loudly.
      return net.connect({ host: '127.0.0.1', port: local ?? 1 });
    },
    upstreamTls: false,
    ...extra,
  };
}

const proxies: { p: NodeProxy; h: ProxyHandle }[] = [];
afterEach(async () => {
  for (const { p, h } of proxies.splice(0)) await p.stop(h);
  seen.length = 0;
  dials.length = 0;
});

const BASE: EgressPlanInput = {
  runId: 'run-1',
  egress: 'package-mirrors',
  allowHosts: [
    'codeload.github.com',
    'private.example.com',
    'meta.example.com',
    'mixed.example.com',
    'six.example.com',
  ],
  mirrors: ['registry.npmjs.org'],
  seat: { passThroughHosts: ['api.anthropic.com'] },
  inject: [],
};

function planOf(over: Partial<EgressPlanInput> = {}): EgressPlan {
  const p = buildEgressPlan({ ...BASE, ...over });
  if (!isEgressPlan(p)) throw new Error(JSON.stringify(p));
  return p;
}

async function start(plan: EgressPlan, secrets: Record<string, string> = {}, extra: Partial<NodeProxyOptions> = {}) {
  const p = new NodeProxy(options(extra));
  const h = await p.start(plan, secrets);
  proxies.push({ p, h });
  return { p, h };
}

function hostPort(url: string): { host: string; port: number } {
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port) };
}

/** Sends CONNECT; resolves with the status and the socket (positioned after the response head). */
function connect(proxyUrl: string, authority: string): Promise<{ status: number; socket: net.Socket; body: string }> {
  return new Promise((resolve, reject) => {
    const s = net.connect(hostPort(proxyUrl));
    let buf = Buffer.alloc(0);
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      s.off('data', onData);
      const head = buf.subarray(0, end).toString();
      const rest = buf.subarray(end + 4);
      const status = Number(head.split(' ')[1]);
      if (status === 200) {
        if (rest.length) s.unshift(rest);
        resolve({ status, socket: s, body: '' });
      } else {
        let body = rest.toString();
        s.on('data', (x) => {
          body += x.toString();
        });
        s.on('close', () => resolve({ status, socket: s, body }));
      }
    };
    s.on('data', onData);
    s.on('error', reject);
    s.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
  });
}

async function connectStatus(proxyUrl: string, authority: string): Promise<number> {
  const r = await connect(proxyUrl, authority);
  r.socket.destroy();
  return r.status;
}

function roundTrip(s: net.Socket, text: string): Promise<string> {
  return new Promise((resolve) => {
    s.once('data', (d) => resolve(d.toString()));
    s.write(text);
  });
}

/** An absolute-form request through the proxy (the reference's plain read path). */
function viaProxy(
  proxyUrl: string,
  target: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; path?: string } = {},
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const req = http.request({
      ...hostPort(proxyUrl),
      method: init.method ?? 'GET',
      path: init.path ?? target,
      headers: { host: u.host, ...init.headers },
      agent: false,
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (d) => {
        body += d.toString();
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

describe('NodeProxy: default deny on the sandbox listener (inv-48 policy group)', () => {
  it('egress none denies every CONNECT and every request, and dials nothing', async () => {
    const { p, h } = await start(planOf({ egress: 'none' }));
    for (const a of ['codeload.github.com:443', 'registry.npmjs.org:443', 'anything.example:443', '169.254.169.254:80'])
      expect(await connectStatus(h.sandbox.url, a), a).toBe(403);
    expect((await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react')).status).toBe(403);
    expect(dials).toEqual([]);
    expect((await p.denials(h)).reduce((n, d) => n + d.count, 0)).toBe(5);
  });

  it.each([
    ['an unlisted host', 'evil.example:443'],
    ['a listed host on port 22', 'codeload.github.com:22'],
    ['a listed host with no port', 'codeload.github.com'],
    ['an IPv4 literal', `${ECHO_IP}:443`],
    ['the metadata address', '169.254.169.254:80'],
    ['an IPv6 literal', '[::1]:443'],
    ['a sub-domain of a listed host', 'x.codeload.github.com:443'],
    ['a seat host', 'api.anthropic.com:443'],
    ['a listed name resolving to a private address', 'private.example.com:443'],
    ['a listed name resolving to the metadata address', 'meta.example.com:443'],
    ['a listed name with one private answer among public ones', 'mixed.example.com:443'],
    ['a listed name resolving to IPv6 only', 'six.example.com:443'],
  ])('CONNECT to %s is 403 and nothing is dialled', async (_why, authority) => {
    const { h } = await start(planOf());
    const r = await connect(h.sandbox.url, authority);
    expect(r.status).toBe(403);
    expect(r.body).toBe(DENY_BODY);
    expect(dials).toEqual([]);
  });

  it('an origin-form request, an https absolute form and a request to a tunnel host are 403', async () => {
    const { h } = await start(planOf());
    expect((await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/', { path: '/' })).status).toBe(403);
    expect((await viaProxy(h.sandbox.url, 'https://registry.npmjs.org/react')).status).toBe(403);
    expect((await viaProxy(h.sandbox.url, 'http://codeload.github.com/x')).status).toBe(403);
    expect((await viaProxy(h.sandbox.url, 'http://registry.npmjs.org:8080/react')).status).toBe(403);
    expect(dials).toEqual([]);
  });

  it('V6-11 fix: a plain-HTTP denial with no port in its authority counts under port 80, a CONNECT under its own', async () => {
    const { p, h } = await start(planOf());
    expect((await viaProxy(h.sandbox.url, 'http://169.254.169.254/latest/meta-data/')).status).toBe(403);
    expect((await viaProxy(h.sandbox.url, 'http://evil.example/x', { path: '/x' })).status).toBe(403);
    expect(await connectStatus(h.sandbox.url, 'evil.example:443')).toBe(403);
    expect(await p.denials(h)).toEqual([
      { host: '169.254.169.254', port: 80, count: 1 },
      { host: 'evil.example', port: 80, count: 1 },
      { host: 'evil.example', port: 443, count: 1 },
    ]);
  });

  it('a Host header that disagrees with the URL is 403 (no routing by one and sending by the other)', async () => {
    const { h } = await start(planOf());
    const r = await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react', { headers: { host: 'api.github.com' } });
    expect(r.status).toBe(403);
    expect(seen).toEqual([]);
  });
});

describe('NodeProxy: host allow-listing', () => {
  it('a listed tunnel host on 443 is tunnelled, bytes unread', async () => {
    const { h } = await start(planOf());
    const r = await connect(h.sandbox.url, 'codeload.github.com:443');
    expect(r.status).toBe(200);
    expect(await roundTrip(r.socket, 'hello')).toBe('echo:hello');
    r.socket.destroy();
    expect(dials).toEqual([`${ECHO_IP}:443`]);
  });

  it('open: any public name on 443 is tunnelled; IP literals, local names, private answers and seat hosts are not', async () => {
    const { h } = await start(planOf({ egress: 'open' }));
    expect(await connectStatus(h.sandbox.url, 'anything.example:443')).toBe(200);
    for (const a of [
      `${ECHO_IP}:443`,
      'localhost:443',
      'postgres:443',
      'metadata.google.internal:443',
      'loop.example.com:443',
      'anything.example:80',
      'api.anthropic.com:443',
    ])
      expect(await connectStatus(h.sandbox.url, a), a).toBe(403);
  });

  it('the seat listener passes only its hosts; the sandbox listener never does', async () => {
    const { h } = await start(planOf());
    if (!h.seat) throw new Error('no seat listener');
    expect(await connectStatus(h.seat.url, 'api.anthropic.com:443')).toBe(200);
    expect(await connectStatus(h.seat.url, 'codeload.github.com:443')).toBe(403);
    expect(await connectStatus(h.seat.url, 'registry.npmjs.org:443')).toBe(403);
    expect(await connectStatus(h.seat.url, 'api.anthropic.com:80')).toBe(403);
    expect(await connectStatus(h.sandbox.url, 'api.anthropic.com:443')).toBe(403);
    expect((await viaProxy(h.seat.url, 'http://api.anthropic.com/')).status).toBe(403);
  });

  it('the two listeners are different ports', async () => {
    const { h } = await start(planOf());
    expect(h.seat?.url).toBeDefined();
    expect(hostPort(h.seat?.url ?? '').port).not.toBe(hostPort(h.sandbox.url).port);
  });

  it('a plan without a seat block has no seat listener', async () => {
    const { h } = await start(planOf({ seat: null }));
    expect(h.seat).toBeNull();
  });
});

describe('NodeProxy: mirrors are read-only (inv-52)', () => {
  it('GET and HEAD reach the mirror without the sandbox credential headers', async () => {
    const { h } = await start(planOf());
    const r = await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react', {
      headers: {
        authorization: 'Bearer sandbox-token',
        cookie: 'a=b',
        'proxy-authorization': 'Basic x',
        accept: 'application/json',
      },
    });
    expect(r.status).toBe(200);
    expect(r.body).toBe('ok GET /react');
    expect((await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react', { method: 'HEAD' })).status).toBe(200);
    expect(seen).toHaveLength(2);
    const got = seen[0]?.headers ?? {};
    expect(got.authorization).toBeUndefined();
    expect(got.cookie).toBeUndefined();
    expect(got['proxy-authorization']).toBeUndefined();
    expect(got.accept).toBe('application/json');
    expect(got.host).toBe('registry.npmjs.org');
  });

  it.each(['POST', 'PUT', 'DELETE', 'PATCH'])('%s to a mirror is 403 and never reaches it', async (method) => {
    const { p, h } = await start(planOf());
    const r = await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react', { method, body: '{"publish":true}' });
    expect(r.status).toBe(403);
    expect(seen).toEqual([]);
    // Absolute-form plain HTTP: counted under port 80 (V6-11 fix; it was 443).
    expect(await p.denials(h)).toEqual([{ host: 'registry.npmjs.org', port: 80, count: 1 }]);
  });

  it('paths with dot segments, escaped slashes or control characters are 403', async () => {
    const { h } = await start(planOf());
    for (const path of ['/a/../b', '/a/%2e%2e/b', '/a%2fb', '/a%5cb', '/./x'])
      expect((await viaProxy(h.sandbox.url, `http://registry.npmjs.org${path}`)).status, path).toBe(403);
    expect(seen).toEqual([]);
  });

  it('a header with an underscore is 403 (Envoy: headers_with_underscores_action REJECT_REQUEST)', async () => {
    const { h } = await start(planOf());
    const r = await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/react', { headers: { x_forwarded_for: '1' } });
    expect(r.status).toBe(403);
  });
});

describe('NodeProxy: ended TLS for read hosts, with the per-sandbox leaf', () => {
  // The per-sandbox CA as EnvoyRunner makes it (ca.ts): a name-constrained CA and one leaf.
  let key = '';
  let cert = '';
  let caPem = '';
  beforeAll(async () => {
    const ca = await makeSandboxCa(['registry.npmjs.org', 'api.github.com']);
    key = ca.leafKeyPem;
    cert = ca.leafCertPem;
    caPem = ca.caPem;
  });

  async function tlsRequest(
    proxyUrl: string,
    connectTo: string,
    host: string,
    method: string,
    path: string,
    headers = {},
    ca = caPem,
  ) {
    const c = await connect(proxyUrl, connectTo);
    if (c.status !== 200) return { status: c.status, body: c.body };
    const s = tls.connect({ socket: c.socket, servername: connectTo.split(':')[0], ca });
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request({ createConnection: () => s, method, path, headers: { host, ...headers } });
      req.on('response', (res) => {
        let body = '';
        res.on('data', (d) => {
          body += d.toString();
        });
        res.on('end', () => {
          s.destroy();
          resolve({ status: res.statusCode ?? 0, body });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('without a leaf, CONNECT to a read host is refused (fail closed)', async () => {
    const { h } = await start(planOf());
    expect(await connectStatus(h.sandbox.url, 'registry.npmjs.org:443')).toBe(403);
  });

  it('with the leaf: GET passes read-only, POST is 403, and the inner Host decides', async () => {
    const { h } = await start(planOf(), {}, { endedTls: { key, cert, caPem } });
    expect(h.sandbox.caPem).toBe(caPem);
    const ok = await tlsRequest(h.sandbox.url, 'registry.npmjs.org:443', 'registry.npmjs.org', 'GET', '/react', {
      authorization: 'Bearer sandbox',
    });
    expect(ok).toEqual({ status: 200, body: 'ok GET /react' });
    expect(seen[0]?.headers.authorization).toBeUndefined();
    expect(
      (await tlsRequest(h.sandbox.url, 'registry.npmjs.org:443', 'registry.npmjs.org', 'POST', '/react')).status,
    ).toBe(403);
    // CONNECT to the mirror, then claim another host inside: denied, the unlisted host is never reached.
    expect((await tlsRequest(h.sandbox.url, 'registry.npmjs.org:443', 'evil.example', 'GET', '/')).status).toBe(403);
    expect((await tlsRequest(h.sandbox.url, 'registry.npmjs.org:443', 'codeload.github.com', 'GET', '/')).status).toBe(
      403,
    );
    expect(seen).toHaveLength(1);
  });

  it('per-run: each plan gets its own CA, which does not vouch for another run leaf', async () => {
    const a = (await start(planOf(), {}, { endedTls: 'per-run' })).h;
    const b = (await start(planOf(), {}, { endedTls: 'per-run' })).h;
    expect(a.sandbox.caPem).toMatch(/^-----BEGIN CERTIFICATE-----/);
    expect(a.sandbox.caPem).not.toBe(b.sandbox.caPem);
    const get = (h: ProxyHandle, ca: string) =>
      tlsRequest(h.sandbox.url, 'registry.npmjs.org:443', 'registry.npmjs.org', 'GET', '/react', {}, ca);
    expect((await get(a, a.sandbox.caPem)).status).toBe(200);
    await expect(get(a, b.sandbox.caPem)).rejects.toThrow();
    // No read host: no CA.
    const none = (
      await start({ ...planOf(), sandbox: { ...planOf().sandbox, mirrors: [] } }, {}, { endedTls: 'per-run' })
    ).h;
    expect(none.sandbox.caPem).toBe('');
  });
});

describe('NodeProxy: injection is bound to its host, method and path (inv-54)', () => {
  const CANARY = 'canary-secret-7f3a9c';
  // Hand-made: buildEgressPlan refuses inject rules while INJECTION_MODE is off.
  const plan: EgressPlan = {
    runId: 'run-1',
    sandbox: {
      mirrors: ['registry.npmjs.org'],
      tunnels: ['codeload.github.com'],
      open: false,
      inject: [
        {
          host: 'api.github.com',
          methods: ['GET', 'POST'],
          pathPrefix: '/repos/o/r/',
          header: 'authorization',
          secretRef: 'gh',
        },
      ],
    },
    seat: null,
  };

  it('buildEgressPlan cannot produce this plan while injection is off', () => {
    const p = buildEgressPlan({ ...BASE, allowHosts: ['api.github.com'], inject: plan.sandbox.inject });
    expect(isEgressPlan(p)).toBe(false);
  });

  it('the secret arrives on the bound rule and overwrites a sandbox-sent header of that name', async () => {
    const { h } = await start(plan, { gh: `Bearer ${CANARY}` });
    const r = await viaProxy(h.sandbox.url, 'http://api.github.com/repos/o/r/pulls', {
      headers: { authorization: 'Bearer sandbox-own', cookie: 'c=1' },
    });
    expect(r.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${CANARY}`);
    expect(seen[0]?.headers.cookie).toBeUndefined();
  });

  it.each([
    ['DELETE', '/repos/o/r/x'],
    ['GET', '/repos/o/other/x'],
    ['GET', '/user'],
    ['GET', '/repos/o/r/../../admin'],
    ['GET', '/repos/o/r/%2e%2e/%2e%2e/admin'],
    ['GET', '/repos%2fo/r/x'],
  ])('%s %s is 403 and nothing reaches the host', async (method, path) => {
    const { h } = await start(plan, { gh: `Bearer ${CANARY}` });
    const r = await viaProxy(h.sandbox.url, `http://api.github.com${path}`, { method });
    expect(r.status).toBe(403);
    expect(seen).toEqual([]);
  });

  it('the secret reaches no other host, and is in no log line, denial or handle', async () => {
    const { p, h } = await start(plan, { gh: `Bearer ${CANARY}` });
    await viaProxy(h.sandbox.url, 'http://registry.npmjs.org/repos/o/r/x');
    await viaProxy(h.sandbox.url, 'http://api.github.com/repos/o/r/x', { method: 'DELETE' });
    await viaProxy(h.sandbox.url, 'http://api.github.com/repos/o/r/x');
    const c = await connect(h.sandbox.url, 'codeload.github.com:443');
    c.socket.destroy();
    const mirrorHit = seen.find((s) => s.headers.host === 'registry.npmjs.org');
    expect(mirrorHit?.headers.authorization).toBeUndefined();
    const everything = JSON.stringify([p.accessLog(h), await p.denials(h), h, await p.list()]);
    expect(everything).not.toContain(CANARY);
  });

  it('start refuses a plan whose rule has no usable secret, naming no value', async () => {
    const p = new NodeProxy(options());
    await expect(p.start(plan, {})).rejects.toThrow(ProxyRefused);
    await expect(p.start(plan, { gh: 'a\r\nx-evil: 1' })).rejects.toThrow(ProxyRefused);
    expect(await p.list()).toEqual([]);
  });
});

describe('NodeProxy: lifecycle, denials and the access log', () => {
  it('start refuses a plan that fails its checks', async () => {
    const p = new NodeProxy(options());
    const bad: EgressPlan = {
      runId: 'run-1',
      sandbox: { mirrors: [], tunnels: ['*.github.com'], open: false, inject: [] },
      seat: null,
    };
    await expect(p.start(bad, {})).rejects.toThrow(ProxyRefused);
  });

  it('counts denials per host and port, and logs fixed fields only', async () => {
    const { p, h } = await start(planOf());
    await connectStatus(h.sandbox.url, 'evil.example:443');
    await connectStatus(h.sandbox.url, 'evil.example:443');
    await connectStatus(h.sandbox.url, 'evil.example:22');
    await connectStatus(h.sandbox.url, 'codeload.github.com:443');
    const d = await p.denials(h);
    expect(d).toEqual([
      { host: 'evil.example', port: 443, count: 2 },
      { host: 'evil.example', port: 22, count: 1 },
    ]);
    const log = p.accessLog(h);
    expect(log).toHaveLength(4);
    for (const line of log) expect(Object.keys(line).sort()).toEqual([...ACCESS_LOG_FIELDS].sort());
    expect(log.filter((l) => l.action === 'allow').map((l) => l.class)).toEqual(['tunnel']);
  });

  it('stop is idempotent, closes both listeners and lists nothing after', async () => {
    const p = new NodeProxy(options());
    const h = await p.start(planOf(), {});
    expect((await p.list('run-1')).map((x) => x.id)).toEqual([h.id]);
    expect(await p.list('other')).toEqual([]);
    await p.stop(h);
    await p.stop(h);
    expect(await p.list()).toEqual([]);
    await expect(connectStatus(h.sandbox.url, 'codeload.github.com:443')).rejects.toThrow();
  });

  it('a crash ends open tunnels and runs onExit (proxy loss, inv-47); a stop does not', async () => {
    const p = new NodeProxy(options());
    const h = await p.start(planOf(), {});
    let exits = 0;
    p.onExit(h, () => {
      exits += 1;
    });
    const c = await connect(h.sandbox.url, 'codeload.github.com:443');
    const closed = new Promise<void>((r) => c.socket.on('close', () => r()));
    await p.crash(h);
    await closed;
    expect(exits).toBe(1);

    const h2 = await p.start(planOf(), {});
    p.onExit(h2, () => {
      exits += 1;
    });
    await p.stop(h2);
    expect(exits).toBe(1);
  });
});

describe('normalisePath', () => {
  it('merges slashes and keeps the query; refuses what Envoy would normalise or reject', () => {
    expect(normalisePath('/a//b?x=../y')).toBe('/a/b?x=../y');
    for (const p of ['a', '/a/../b', '/a/./b', '/a%2Fb', '/a%5Cb', '/a%2E%2E/b', '/a\\b', '/a\u0000b', '/a%00'])
      expect(normalisePath(p), p).toBeNull();
  });
});
