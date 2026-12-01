// NodeProxy: the test-only reference proxy (plan-v0.6 §3.3 "Processes", owner call 5). It reads the
// same EgressPlan as `renderEnvoy` and applies the same rules, so suites can prove a deny where no
// Envoy exists. Dependency-cruiser's `reference-proxy-test-only` rule keeps it out of every shipped
// import, wiring included (it is exported only as `@asf/proxy/testing`). It is not hardened for
// production traffic.
//
// What it mirrors from the rendered Envoy:
// - sandbox listener: CONNECT `<tunnel|open>:443` is a byte tunnel; CONNECT `<mirror|inject>:443`
//   ends TLS (with `endedTls`: the per-sandbox leaf, `per-run` as EnvoyRunner makes it) and routes
//   the inner request by its Host;
//   everything else is 403. IP literals, other ports and unlisted names are 403.
// - read hosts: mirrors GET/HEAD only, the sandbox's Authorization, Cookie and Proxy-Authorization
//   removed; inject hosts only on a bound method and path prefix (first rule in plan order), the
//   secret written over any header of that name the sandbox sent.
// - seat listener: CONNECT `<pass-through>:443` only.
// - Every resolved address must be public IPv4 or the request is 403 (inv-48's "a listed name
//   resolving to a private address"). This is the one rule Envoy's config cannot express: see
//   notes/ahead-v06-egress.md.
// Extra, for test convenience: an absolute-form `http://<read host>/...` request is read the same
// way as an ended TLS request (the upstream is still TLS unless `upstreamTls: false`).
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import { type AddressInfo, isIP, connect as netConnect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import tls from 'node:tls';
import {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type Proxy as EgressProxy,
  type InjectRule,
  type ProxyHandle,
  ProxyRefused,
  type ProxySpec,
  type Refusal,
} from '@asf/seams';
import { makeSandboxCa } from './ca.js';
import { hostProblem, isPublicIPv4, splitAuthority } from './hosts.js';
import { planProblems } from './plan.js';
import { MIRROR_METHODS, SANDBOX_CREDENTIAL_HEADERS } from './render.js';
import { DENY_BODY, type HostClass, type ListenerName } from './schema.js';

/** One access-log line: the same fixed fields as the rendered Envoy's JSON format. */
export interface AccessLogLine {
  listener: ListenerName;
  authority: string;
  method: string;
  code: number;
  action: 'allow' | 'deny' | 'error';
  class: HostClass;
}

export interface NodeProxyOptions {
  /** IPv4 addresses for a name. Default: the system resolver, IPv4 only. */
  resolve?: (host: string) => Promise<string[]>;
  /** A TCP connection to a resolved address. Default: `net.connect`. Tests map test addresses to local servers. */
  dial?: (address: string, port: number) => Socket;
  /**
   * How TLS to a read host (mirror, inject) is ended. `per-run`: a fresh CA and leaf per started
   * plan (`makeSandboxCa`, as EnvoyRunner does); its CA is the handle's `sandbox.caPem`. A fixed
   * leaf and CA: tests. Absent: CONNECT to a read host is 403.
   */
  endedTls?: EndedTls | 'per-run';
  /** Whether a read host's upstream speaks TLS. Default true. */
  upstreamTls?: boolean;
  /** Extra trust for upstream TLS (tests). */
  upstreamCa?: string;
  /** Address both listeners bind. Default 127.0.0.1. */
  listenHost?: string;
  onLog?: (line: AccessLogLine) => void;
}

/** The port of a plain-HTTP request whose authority names none. */
const HTTP_PORT = 80;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'host',
]);

export interface EndedTls {
  key: string;
  cert: string;
  caPem: string;
}

interface Running {
  handle: ProxyHandle;
  endedTls: EndedTls | null;
  plan: EgressPlan;
  secrets: Record<string, string>;
  servers: http.Server[];
  sockets: Set<Duplex>;
  denials: Map<string, { host: string; port: number; count: number }>;
  log: AccessLogLine[];
  exitCbs: (() => void)[];
  stopped: boolean;
}

type Target = { cls: HostClass; readHost: boolean };

export class NodeProxy implements EgressProxy {
  readonly adapter = 'node-reference';
  private readonly running = new Map<string, Running>();
  private readonly resolve: (host: string) => Promise<string[]>;
  private readonly dial: (address: string, port: number) => Socket;

  constructor(private readonly opts: NodeProxyOptions = {}) {
    this.resolve = opts.resolve ?? (async (h) => (await lookup(h, { all: true, family: 4 })).map((a) => a.address));
    this.dial = opts.dial ?? ((address, port) => netConnect({ host: address, port }));
  }

  async start(plan: EgressPlan, secrets: Record<string, string>): Promise<ProxyHandle> {
    const problems: Refusal[] = planProblems(plan).map((p) => ({ rule: EGRESS_PLAN_RULES.badPlan, message: p }));
    plan.sandbox.inject.forEach((r, i) => {
      const s = secrets[r.secretRef];
      if (typeof s !== 'string' || s.length === 0 || /[\r\n\0]/.test(s))
        problems.push({
          rule: EGRESS_PLAN_RULES.missingSecret,
          message: `inject[${i}]: no usable secret for its secretRef`,
        });
    });
    if (problems.length > 0) throw new ProxyRefused(problems);

    const id = `np-${plan.runId}-${randomBytes(4).toString('hex')}`;
    const run: Running = {
      handle: { id, runId: plan.runId, sandbox: { url: '', caPem: '' }, seat: null },
      endedTls: await this.endedTlsFor(plan),
      plan,
      secrets: { ...secrets },
      servers: [],
      sockets: new Set(),
      denials: new Map(),
      log: [],
      exitCbs: [],
      stopped: false,
    };
    const host = this.opts.listenHost ?? '127.0.0.1';
    const sandbox = await this.listen(run, 'sandbox', host);
    run.handle.sandbox = { url: `http://${host}:${sandbox}`, caPem: run.endedTls?.caPem ?? '' };
    if (plan.seat) {
      const seat = await this.listen(run, 'seat', host);
      run.handle.seat = { url: `http://${host}:${seat}`, caPem: '' } satisfies ProxySpec;
    }
    this.running.set(id, run);
    return run.handle;
  }

  async stop(h: ProxyHandle): Promise<void> {
    const run = this.running.get(h.id);
    if (!run) return;
    this.running.delete(h.id);
    await this.close(run);
  }

  async list(runId?: string): Promise<ProxyHandle[]> {
    return [...this.running.values()].map((r) => r.handle).filter((h) => runId === undefined || h.runId === runId);
  }

  onExit(h: ProxyHandle, cb: () => void): void {
    this.running.get(h.id)?.exitCbs.push(cb);
  }

  async denials(h: ProxyHandle): Promise<{ host: string; port: number; count: number }[]> {
    const run = this.running.get(h.id);
    return run ? [...run.denials.values()].map((d) => ({ ...d })) : [];
  }

  /** Test helper: the access-log lines so far. */
  accessLog(h: ProxyHandle): AccessLogLine[] {
    return [...(this.running.get(h.id)?.log ?? [])];
  }

  /** Test helper: the proxy dies (proxy loss, inv-47). Listeners close and `onExit` callbacks run. */
  async crash(h: ProxyHandle): Promise<void> {
    const run = this.running.get(h.id);
    if (!run) return;
    this.running.delete(h.id);
    await this.close(run);
    for (const cb of run.exitCbs) cb();
  }

  // ---- internals ----

  private async endedTlsFor(plan: EgressPlan): Promise<EndedTls | null> {
    const o = this.opts.endedTls;
    if (o !== 'per-run') return o ?? null;
    const hosts = [...new Set([...plan.sandbox.mirrors, ...plan.sandbox.inject.map((r) => r.host)])];
    if (hosts.length === 0) return null;
    const ca = await makeSandboxCa(hosts);
    return { key: ca.leafKeyPem, cert: ca.leafCertPem, caPem: ca.caPem };
  }

  private async close(run: Running): Promise<void> {
    run.stopped = true;
    for (const s of run.sockets) s.destroy();
    await Promise.all(run.servers.map((s) => new Promise<void>((res) => s.close(() => res()))));
  }

  private async listen(run: Running, listener: 'sandbox' | 'seat', host: string): Promise<number> {
    const server = http.createServer({ requireHostHeader: true });
    server.on('connection', (s: Socket) => {
      run.sockets.add(s);
      s.on('close', () => run.sockets.delete(s));
    });
    server.on('request', (req, res) => {
      void this.onRequest(run, listener, req, res).catch(() => res.destroy());
    });
    server.on('connect', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.onConnect(run, listener, req, socket, head).catch(() => socket.destroy());
    });
    server.on('clientError', (_e, socket) => socket.destroy());
    run.servers.push(server);
    await new Promise<void>((res) => server.listen(0, host, res));
    return (server.address() as AddressInfo).port;
  }

  private record(run: Running, line: AccessLogLine, host: string, port: number): void {
    run.log.push(line);
    this.opts.onLog?.(line);
    if (line.action !== 'deny') return;
    const h = host.slice(0, 253);
    const key = `${h}:${port}`;
    const d = run.denials.get(key) ?? { host: h, port, count: 0 };
    d.count += 1;
    run.denials.set(key, d);
  }

  /** The class of a CONNECT target on a listener, or null when it is denied by name or port. */
  private classify(run: Running, listener: 'sandbox' | 'seat', host: string, port: number): Target | null {
    const { sandbox, seat } = run.plan;
    if (port !== 443 || isIP(host) !== 0) return null;
    if (listener === 'seat') return seat?.passThrough.includes(host) ? { cls: 'seat', readHost: false } : null;
    if (seat?.passThrough.includes(host)) return null;
    if (sandbox.tunnels.includes(host)) return { cls: 'tunnel', readHost: false };
    if (sandbox.mirrors.includes(host)) return { cls: 'mirror', readHost: true };
    if (sandbox.inject.some((r) => r.host === host)) return { cls: 'inject', readHost: true };
    if (sandbox.open && hostProblem(host) === null) return { cls: 'open', readHost: false };
    return null;
  }

  private readClass(run: Running, host: string): 'mirror' | 'inject' | null {
    if (run.plan.sandbox.mirrors.includes(host)) return 'mirror';
    if (run.plan.sandbox.inject.some((r) => r.host === host)) return 'inject';
    return null;
  }

  private async publicAddress(host: string): Promise<string | null> {
    let addrs: string[];
    try {
      addrs = await this.resolve(host);
    } catch {
      return null;
    }
    // Every answer must be public: a mixed answer is how rebinding reaches a private address.
    if (addrs.length === 0 || !addrs.every(isPublicIPv4)) return null;
    return addrs[0] ?? null;
  }

  private async onConnect(
    run: Running,
    listener: 'sandbox' | 'seat',
    req: http.IncomingMessage,
    client: Duplex,
    head: Buffer,
  ): Promise<void> {
    run.sockets.add(client);
    client.on('close', () => run.sockets.delete(client));
    client.on('error', () => client.destroy());
    const authority = req.url ?? '';
    const parsed = authority.includes(':') ? splitAuthority(authority, 0) : null;
    const host = parsed?.host ?? authority.toLowerCase();
    const port = parsed?.port ?? 0;
    const target = parsed ? this.classify(run, listener, parsed.host, parsed.port) : null;
    const denyConnect = (cls: HostClass) => {
      this.record(run, { listener, authority, method: 'CONNECT', code: 403, action: 'deny', class: cls }, host, port);
      client.end(
        `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(DENY_BODY)}\r\nconnection: close\r\n\r\n${DENY_BODY}`,
      );
    };
    if (!target) return denyConnect(listener === 'seat' ? 'default' : this.deniedClass(run, host));

    if (target.readHost) {
      const ended = run.endedTls;
      if (!ended) return denyConnect(target.cls);
      this.record(
        run,
        { listener, authority, method: 'CONNECT', code: 200, action: 'allow', class: target.cls },
        host,
        port,
      );
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) client.unshift(head);
      const tlsSock = new tls.TLSSocket(client as Socket, { isServer: true, key: ended.key, cert: ended.cert });
      tlsSock.on('error', () => tlsSock.destroy());
      run.sockets.add(tlsSock);
      const inner = http.createServer({ requireHostHeader: true }, (ireq, ires) => {
        const hostHeader = splitAuthority(ireq.headers.host ?? '', 443);
        void this.read(run, ireq, ires, hostHeader?.host ?? '', ireq.url ?? '', ireq.headers.host ?? '').catch(() =>
          ires.destroy(),
        );
      });
      inner.emit('connection', tlsSock);
      return;
    }

    const address = await this.publicAddress(host);
    if (!address) return denyConnect(target.cls);
    const upstream = this.dial(address, 443);
    run.sockets.add(upstream);
    upstream.on('close', () => run.sockets.delete(upstream));
    let connected = false;
    upstream.once('connect', () => {
      connected = true;
      this.record(
        run,
        { listener, authority, method: 'CONNECT', code: 200, action: 'allow', class: target.cls },
        host,
        port,
      );
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => {
      if (!connected) {
        this.record(
          run,
          { listener, authority, method: 'CONNECT', code: 502, action: 'error', class: target.cls },
          host,
          port,
        );
        client.end('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n');
      } else client.destroy();
    });
  }

  private deniedClass(run: Running, host: string): HostClass {
    if (run.plan.seat?.passThrough.includes(host)) return 'seat';
    if (run.plan.sandbox.tunnels.includes(host)) return 'tunnel';
    return this.readClass(run, host) ?? 'default';
  }

  private async onRequest(
    run: Running,
    listener: 'sandbox' | 'seat',
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const url = req.url ?? '';
    if (listener === 'sandbox' && url.startsWith('http://')) {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return this.deny(run, listener, req, res, url, 'default');
      }
      const headerHost = (req.headers.host ?? '').toLowerCase();
      // The URL's host decides, and the Host header must agree with it (no routing by one, sending by the other).
      if (u.port !== '' || u.username !== '' || u.password !== '' || headerHost !== u.hostname) {
        return this.deny(run, listener, req, res, u.host, 'default', HTTP_PORT);
      }
      // Pass the raw path after the authority, so the path checks see exactly what was sent.
      const rawPath = url.slice(`http://${u.host}`.length) || '/';
      return this.read(run, req, res, u.hostname, rawPath, u.host, HTTP_PORT);
    }
    const authority = req.headers.host ?? '';
    return this.deny(
      run,
      listener,
      req,
      res,
      authority,
      listener === 'seat' ? 'default' : this.deniedClass(run, authority),
      HTTP_PORT,
    );
  }

  private deny(
    run: Running,
    listener: ListenerName,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    authority: string,
    cls: HostClass,
    /** A plain-HTTP request names port 80 when its authority has none (V6-11 fix: was always 443). */
    defaultPort = 443,
  ): void {
    const p = splitAuthority(authority, defaultPort);
    this.record(
      run,
      { listener, authority, method: req.method ?? '', code: 403, action: 'deny', class: cls },
      p?.host ?? authority.toLowerCase(),
      p?.port ?? 0,
    );
    req.resume();
    res.writeHead(403, { 'content-type': 'text/plain', connection: 'close' }).end(DENY_BODY);
  }

  /** A request to a read host (mirror or inject), after TLS ended or in absolute form. */
  private async read(
    run: Running,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    host: string,
    rawPath: string,
    authority: string,
    /** The port a denial is counted under when the authority names none (80: absolute-form HTTP). */
    defaultPort = 443,
  ): Promise<void> {
    const listener: ListenerName = 'sandbox_ended';
    const deny = (c: HostClass) => this.deny(run, listener, req, res, authority, c, defaultPort);
    const cls = this.readClass(run, host);
    if (!cls) return deny('default');
    const path = normalisePath(rawPath);
    const method = req.method ?? '';
    if (path === null || Object.keys(req.headers).some((k) => k.includes('_'))) return deny(cls);

    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP_BY_HOP.has(k)) continue;
      headers[k] = v;
    }
    let rule: InjectRule | undefined;
    if (cls === 'mirror') {
      if (!(MIRROR_METHODS as readonly string[]).includes(method)) return deny(cls);
      for (const h of SANDBOX_CREDENTIAL_HEADERS) delete headers[h];
    } else {
      rule = run.plan.sandbox.inject.find(
        (r) => r.host === host && r.methods.includes(method) && path.startsWith(r.pathPrefix),
      );
      if (!rule) return deny(cls);
      for (const h of SANDBOX_CREDENTIAL_HEADERS) delete headers[h];
      headers[rule.header] = run.secrets[rule.secretRef] ?? '';
    }

    const address = await this.publicAddress(host);
    if (!address) return deny(cls);
    const raw = this.dial(address, 443);
    run.sockets.add(raw);
    raw.on('close', () => run.sockets.delete(raw));
    const sock: Duplex =
      this.opts.upstreamTls === false
        ? raw
        : tls.connect({ socket: raw, servername: host, ...(this.opts.upstreamCa ? { ca: this.opts.upstreamCa } : {}) });
    const up = http.request({
      createConnection: () => sock,
      method,
      path,
      headers: { ...headers, host, connection: 'close' },
    });
    up.on('response', (ures) => {
      this.record(
        run,
        { listener, authority, method, code: ures.statusCode ?? 0, action: 'allow', class: cls },
        host,
        443,
      );
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ures.headers)) if (v !== undefined && !HOP_BY_HOP.has(k)) out[k] = v;
      res.writeHead(ures.statusCode ?? 502, out);
      ures.pipe(res);
    });
    up.on('error', () => {
      if (!res.headersSent) {
        this.record(run, { listener, authority, method, code: 502, action: 'error', class: cls }, host, 443);
        res.writeHead(502, { 'content-type': 'text/plain', connection: 'close' }).end('upstream failed\n');
      } else res.destroy();
    });
    req.pipe(up);
  }
}

/**
 * The path a read rule is compared against: origin form, slashes merged, query kept. Null (deny)
 * on a dot segment, an escaped slash, dot or backslash, a backslash or a control character: Envoy
 * normalises or rejects those; the reference refuses, which is never wider.
 */
export function normalisePath(raw: string): string | null {
  if (!raw.startsWith('/')) return null;
  const q = raw.indexOf('?');
  const p = q < 0 ? raw : raw.slice(0, q);
  const query = q < 0 ? '' : raw.slice(q);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  if (/[\\\u0000-\u001f\u007f#]/.test(p) || /%(2f|5c|2e|00)/i.test(p)) return null;
  const merged = p.replace(/\/{2,}/g, '/');
  if (merged.split('/').some((s) => s === '.' || s === '..')) return null;
  return merged + query;
}
