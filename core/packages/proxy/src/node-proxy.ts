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
// - v0.7 model rule (plan-v0.7 3.1, 3.2): CONNECT `<model host>:443` ends TLS like a read host.
//   `decideModel` (model-rule.ts) admits only `POST` on an exact bound path; the key from the
//   rule's secret is written over every credential header. Usage mode reads the request body and
//   applies the route's `checkRequest` (forwarding the body it returns). A metered path is admitted
//   by the binding's meter first (fail closed; `open-calls` is 429), and recorded once at call end
//   with the binding's IDs, the route's reading of the answer and `drift` when `checkAnswer` fails.
//   Decision 59 (record-only budgets): the proxy only carries the meter's answer. The service's
//   meter admits past every cap (it reports them, `budget.warning`), so the proxy refuses no call on
//   a budget verdict; what it still refuses is security: a step ended for drift, a meter it cannot
//   reach (a call nobody can record never goes), and every host, path, header and body rule above.
// - v0.7 MCP door (plan-v0.7 3.5, inv-69): with `EgressPlan.mcp` and `mcpUpstream`, an absolute-form
//   `POST http://127.0.0.1:<door port><door path>` (or `localhost`) is forwarded to the service's MCP
//   listener with a loopback Host, nothing injected and no Origin; any other method, path, query or
//   port of the service is 403. Envoy does not render the door yet (its runner refuses key routes
//   until spike T-1 anyway).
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
  ANSWER_CLASSES,
  type AnswerClass,
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type Proxy as EgressProxy,
  type InjectRule,
  type KeyRoute,
  type ModelBinding,
  type ProxyHandle,
  ProxyRefused,
  type ProxySpec,
  type Refusal,
  type UsageReader,
  type UsageRecord,
} from '@asf/seams';
import { makeSandboxCa } from './ca.js';
import { hostProblem, isPublicIPv4, splitAuthority } from './hosts.js';
import { type MeterClient, meterClient } from './meter-client.js';
import { decideModel } from './model-rule.js';
import { planProblems } from './plan.js';
import { MIRROR_METHODS, SANDBOX_CREDENTIAL_HEADERS } from './render.js';
import { DENY_BODY, type HostClass, type ListenerName } from './schema.js';
import { guardedReader, usageRecordOf } from './usage.js';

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
  /** v0.7: the meter's admit and record timeouts (`meter-client.ts`). */
  meterTimeoutMs?: number;
  /**
   * v0.7 (plan-v0.7 3.5, inv-69; request V7-4): where the MCP door rule (`EgressPlan.mcp`) forwards:
   * the service's MCP listener on this host (`address`; `port` defaults to the plan's door port).
   * Absent: a plan with `mcp` is refused (`bad-mcp-rule`), fail closed.
   */
  mcpUpstream?: { address: string; port?: number };
}

/** The largest request body the model rule reads in usage mode; a larger one is 413. */
export const MODEL_BODY_MAX = 32 * 1024 * 1024;

/** The names the MCP door is reached by from the microVM: loopback, as the door's own URL says (3.5). */
const MCP_DOOR_NAMES = new Set(['127.0.0.1', 'localhost']);

/** Headers never forwarded to the MCP door: nothing a browser or another credential could bring. */
const MCP_DROPPED_HEADERS = new Set([
  'origin',
  'cookie',
  'proxy-authorization',
  'referer',
  'forwarded',
  'x-forwarded-for',
]);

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
  /** The model binding: the route, the guarded meter and the IDs every record carries. */
  model: { route: KeyRoute; meter: MeterClient; runId: string | null; stepId: string } | null;
  /** Records not yet handed to the meter (`stop` waits for them). */
  pending: Set<Promise<void>>;
  servers: http.Server[];
  sockets: Set<Duplex>;
  denials: Map<string, { host: string; port: number; count: number }>;
  log: AccessLogLine[];
  exitCbs: (() => void)[];
  stopped: boolean;
  /** Review fix S6: the lease ended; no secret is held and nothing that would carry one is forwarded. */
  revoked: boolean;
}

type Target = { cls: HostClass; readHost: boolean };

export class NodeProxy implements EgressProxy {
  readonly adapter = 'node-reference';
  readonly carriesModelRule = true;
  private readonly running = new Map<string, Running>();
  private readonly resolve: (host: string) => Promise<string[]>;
  private readonly dial: (address: string, port: number) => Socket;

  constructor(private readonly opts: NodeProxyOptions = {}) {
    this.resolve = opts.resolve ?? (async (h) => (await lookup(h, { all: true, family: 4 })).map((a) => a.address));
    this.dial = opts.dial ?? ((address, port) => netConnect({ host: address, port }));
  }

  async start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle> {
    const problems: Refusal[] = planProblems(plan).map((p) => ({ rule: EGRESS_PLAN_RULES.badPlan, message: p }));
    const usable = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 4096 && !/[\r\n\0]/.test(s);
    plan.sandbox.inject.forEach((r, i) => {
      if (!usable(secrets[r.secretRef]))
        problems.push({
          rule: EGRESS_PLAN_RULES.missingSecret,
          message: `inject[${i}]: no usable secret for its secretRef`,
        });
    });
    problems.push(...modelStartProblems(plan, secrets, model, usable));
    // inv-69: the door is served only where this proxy knows the service's MCP listener.
    if (plan.mcp && !this.opts.mcpUpstream)
      problems.push({ rule: EGRESS_PLAN_RULES.badMcpRule, message: 'mcp: no MCP upstream is configured' });
    if (problems.length > 0) throw new ProxyRefused(problems);

    const id = `np-${plan.runId}-${randomBytes(4).toString('hex')}`;
    const run: Running = {
      handle: { id, runId: plan.runId, sandbox: { url: '', caPem: '' }, seat: null },
      endedTls: await this.endedTlsFor(plan),
      plan,
      secrets: { ...secrets },
      model:
        plan.model && model
          ? {
              route: model.route,
              meter: meterClient(model.meter, {
                ...(this.opts.meterTimeoutMs ? { admitTimeoutMs: this.opts.meterTimeoutMs } : {}),
                ...(this.opts.meterTimeoutMs ? { recordTimeoutMs: this.opts.meterTimeoutMs } : {}),
              }),
              runId: model.runId,
              stepId: model.stepId,
            }
          : null,
      pending: new Set(),
      servers: [],
      sockets: new Set(),
      denials: new Map(),
      log: [],
      exitCbs: [],
      stopped: false,
      revoked: false,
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

  /**
   * v0.7 (identity 7; request V7-6 #3): a renewed lease. Each named secret the proxy already holds
   * gets its new value for every later request; an unknown name or an unusable value refuses the
   * whole renewal (nothing changes) and the message names no secret.
   */
  async renew(h: ProxyHandle, secrets: Record<string, string>): Promise<void> {
    const run = this.running.get(h.id);
    const names = Object.keys(secrets);
    const usable = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 4096 && !/[\r\n\0]/.test(v);
    if (
      !run ||
      run.stopped ||
      run.revoked ||
      names.length === 0 ||
      names.some((n) => !Object.hasOwn(run.secrets, n) || !usable(secrets[n]))
    )
      throw new ProxyRefused([{ rule: EGRESS_PLAN_RULES.missingSecret, message: 'renew: unknown or unusable secret' }]);
    for (const n of names) run.secrets[n] = secrets[n] as string;
  }

  /**
   * Review fix S6 (identity 9): the lease ended or lapsed. Every secret is dropped and every later
   * request to the model host (metered or not) or an inject host is refused 403, nothing
   * forwarded; the listeners stay, so a quarantined sandbox keeps its address. Idempotent.
   */
  async revoke(h: ProxyHandle): Promise<void> {
    const run = this.running.get(h.id);
    if (!run) return;
    run.revoked = true;
    for (const k of Object.keys(run.secrets)) delete run.secrets[k];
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
    const hosts = [
      ...new Set([
        ...plan.sandbox.mirrors,
        ...plan.sandbox.inject.map((r) => r.host),
        ...(plan.model ? [plan.model.host] : []),
      ]),
    ];
    if (hosts.length === 0) return null;
    const ca = await makeSandboxCa(hosts);
    return { key: ca.leafKeyPem, cert: ca.leafCertPem, caPem: ca.caPem };
  }

  private async close(run: Running): Promise<void> {
    run.stopped = true;
    for (const s of run.sockets) s.destroy();
    await Promise.all(run.servers.map((s) => new Promise<void>((res) => s.close(() => res()))));
    // Every call in flight is recorded (status 0 when no answer came) before the proxy is gone.
    while (run.pending.size > 0) await Promise.allSettled([...run.pending]);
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
    if (run.plan.model?.host === host) return { cls: 'model', readHost: true };
    if (sandbox.open && hostProblem(host) === null) return { cls: 'open', readHost: false };
    return null;
  }

  private readClass(run: Running, host: string): 'mirror' | 'inject' | 'model' | null {
    if (run.plan.sandbox.mirrors.includes(host)) return 'mirror';
    if (run.plan.sandbox.inject.some((r) => r.host === host)) return 'inject';
    if (run.plan.model?.host === host) return 'model';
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
      // v0.7 (3.5, inv-69): the MCP door, by its loopback name and port only.
      if (run.plan.mcp && u.port === String(run.plan.mcp.port) && MCP_DOOR_NAMES.has(u.hostname)) {
        return this.mcpCall(run, req, res, url, u);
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
    if (cls === 'model') return this.modelCall(run, req, res, host, rawPath, authority, deny);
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
      if (!rule || run.revoked) return deny(cls);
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

  /**
   * One request to the MCP door (plan-v0.7 3.5, inv-69; request V7-4): `POST` on the plan's path
   * exactly (no query, no user info), the Host header the URL's own, forwarded to the service's MCP
   * listener with `Host: 127.0.0.1:<port>` (its DNS-rebinding guard stays) and nothing added: no
   * secret, no `Origin`, no cookie or proxy credential. The sandbox's own `Authorization` (its run
   * token) passes: the door checks it against the step. Anything else is 403 and never forwarded.
   */
  private mcpCall(run: Running, req: http.IncomingMessage, res: http.ServerResponse, url: string, u: URL): void {
    const door = run.plan.mcp;
    const up = this.opts.mcpUpstream;
    const method = req.method ?? '';
    const deny = () => this.deny(run, 'sandbox', req, res, u.host, 'mcp', HTTP_PORT);
    const rawPath = url.slice(`http://${u.host}`.length);
    const headerHost = (req.headers.host ?? '').toLowerCase();
    if (
      !door ||
      !up ||
      method !== 'POST' ||
      rawPath !== door.path ||
      u.username !== '' ||
      u.password !== '' ||
      headerHost !== u.host.toLowerCase() ||
      Object.keys(req.headers).some((k) => k.includes('_'))
    ) {
      deny();
      return;
    }
    const port = up.port ?? door.port;
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP_BY_HOP.has(k) || MCP_DROPPED_HEADERS.has(k)) continue;
      headers[k] = v;
    }
    const authority = u.host;
    const fwd = http.request({
      host: up.address,
      port,
      method,
      path: door.path,
      headers: { ...headers, host: `127.0.0.1:${port}`, connection: 'close' },
    });
    fwd.on('response', (ures) => {
      this.record(
        run,
        { listener: 'sandbox', authority, method, code: ures.statusCode ?? 0, action: 'allow', class: 'mcp' },
        u.hostname,
        door.port,
      );
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ures.headers)) if (v !== undefined && !HOP_BY_HOP.has(k)) out[k] = v;
      res.writeHead(ures.statusCode ?? 502, out);
      ures.pipe(res);
    });
    fwd.on('error', () => {
      if (!res.headersSent) {
        this.record(
          run,
          { listener: 'sandbox', authority, method, code: 502, action: 'error', class: 'mcp' },
          u.hostname,
          door.port,
        );
        res.writeHead(502, { 'content-type': 'text/plain', connection: 'close' }).end('upstream failed\n');
      } else res.destroy();
    });
    req.pipe(fwd);
  }

  /**
   * One request to the model host (plan-v0.7 3.1, 3.2). The order is fail-closed: the rule's
   * decision, then (usage mode) the route's request check, then the host's address, then `admit`;
   * only an admitted call is forwarded, and every admitted call gets one record.
   */
  private async modelCall(
    run: Running,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    host: string,
    rawPath: string,
    authority: string,
    deny: (c: HostClass) => void,
  ): Promise<void> {
    const rule = run.plan.model;
    const bound = run.model;
    if (!rule || !bound) return deny('model');
    const method = req.method ?? '';
    const listener: ListenerName = 'sandbox_ended';
    const refuse = (code: number, why: string) => {
      this.record(run, { listener, authority, method, code, action: 'deny', class: 'model' }, host, 443);
      req.resume();
      res
        .writeHead(code, { 'content-type': 'application/json', connection: 'close' })
        .end(JSON.stringify({ type: 'error', error: { type: 'proxy_refused', message: why } }));
    };
    // Envoy rejects underscores in header names; the reference refuses them too (never wider).
    if (Object.keys(req.headers).some((k) => k.includes('_'))) return deny('model');
    // Review fix S6: after the lease ended no request to the model host carries anything.
    if (run.revoked) return refuse(403, 'lease-ended');
    const d = decideModel(
      rule,
      { method, host: authority, target: rawPath, headers: req.headers },
      run.secrets[rule.secretRef] ?? '',
    );
    if (!d.ok) return deny('model');

    // Review fix S1: every metered request's body is read and passes the route's check, in both
    // meter modes (count mode reads it only for this; it prices nothing from it): no server tool,
    // remote MCP server, fetched source or priced field reaches the provider. Usage mode also takes
    // the asked model for the drift check. (Envoy: an ext_authz with the body, spikes T-1/ID-1.)
    let body: Buffer | null = null;
    let asked: string | null = null;
    if (d.metered) {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MODEL_BODY_MAX) return refuse(413, 'request body too large');
        chunks.push(c as Buffer);
      }
      body = Buffer.concat(chunks);
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        parsed = null;
      }
      let c: ReturnType<KeyRoute['checkRequest']>;
      try {
        c = bound.route.checkRequest(parsed);
      } catch {
        return refuse(403, 'request check failed');
      }
      if (!c.ok) return refuse(403, c.reason);
      if (rule.mode === 'usage') asked = c.model;
      if (c.body) body = Buffer.from(JSON.stringify(c.body), 'utf8');
    }

    const address = await this.publicAddress(host);
    if (!address) return deny('model');

    let seq = 0;
    if (d.metered) {
      const a = await bound.meter.admit(bound.stepId);
      if (!a.ok) return refuse(a.reason === 'open-calls' ? 429 : 403, a.reason);
      seq = a.seq;
    }

    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(d.headers)) if (!HOP_BY_HOP.has(k) && k !== 'content-length') headers[k] = v;
    if (body) headers['content-length'] = String(body.length);
    else if (req.headers['content-length'] !== undefined) headers['content-length'] = req.headers['content-length'];
    else if (req.headers['transfer-encoding'] !== undefined) headers['transfer-encoding'] = 'chunked';

    let status = 0;
    let reader: UsageReader | null = null;
    // Review fix C2: a non-2xx answer's body (its first `ERROR_BODY_MAX` bytes) for the route's
    // `classifyAnswer`, in both meter modes.
    let errorBody: Buffer[] | null = null;
    let errorBytes = 0;
    let finished = false;
    let settle!: () => void;
    const settled = new Promise<void>((r) => {
      settle = r;
    });
    if (d.metered) run.pending.add(settled);
    const finish = () => {
      if (finished) return;
      finished = true;
      if (!d.metered) return settle();
      const reading = reader ? reader.finish() : null;
      const rec = usageRecordOf({ runId: bound.runId, stepId: bound.stepId, seq }, status, reading, rule.mode);
      let fine = true;
      if (asked !== null) {
        try {
          fine = bound.route.checkAnswer(asked, rec) === true;
        } catch {
          fine = false;
        }
      }
      const answer = status === 0 ? undefined : classify(bound.route, status, errorBody);
      const out: UsageRecord = { ...rec, ...(fine ? {} : { drift: true }), ...(answer ? { answer } : {}) };
      void bound.meter.record(out).finally(() => {
        run.pending.delete(settled);
        settle();
      });
    };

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
      path: rawPath,
      headers: { ...headers, host, connection: 'close' },
    });
    up.on('response', (ures) => {
      status = ures.statusCode ?? 0;
      if (rule.mode === 'usage' && d.metered)
        reader = guardedReader(() => bound.route.usageReader(ures.headers['content-type']));
      if (d.metered && (status < 200 || status >= 300)) errorBody = [];
      this.record(run, { listener, authority, method, code: status, action: 'allow', class: 'model' }, host, 443);
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(ures.headers)) if (v !== undefined && !HOP_BY_HOP.has(k)) out[k] = v;
      res.writeHead(status || 502, out);
      ures.on('data', (c: Buffer) => {
        reader?.push(c);
        if (errorBody && errorBytes < ERROR_BODY_MAX) {
          const part = c.subarray(0, ERROR_BODY_MAX - errorBytes);
          errorBody.push(part);
          errorBytes += part.length;
        }
        res.write(c);
      });
      ures.on('end', () => {
        res.end();
        finish();
      });
      ures.on('error', () => {
        res.destroy();
        finish();
      });
      ures.on('close', () => {
        if (!ures.complete) res.destroy();
        finish();
      });
    });
    up.on('error', () => {
      if (!res.headersSent) {
        this.record(run, { listener, authority, method, code: 502, action: 'error', class: 'model' }, host, 443);
        res.writeHead(502, { 'content-type': 'text/plain', connection: 'close' }).end('upstream failed\n');
      } else res.destroy();
      finish();
    });
    // The client cut the call: stop the upstream call and record what was read (incomplete).
    res.on('close', () => {
      if (!finished) {
        up.destroy();
        finish();
      }
    });
    if (body) up.end(body);
    else req.pipe(up);
  }
}

/** The most of a non-2xx answer's body read for its class (error bodies are small JSON). */
export const ERROR_BODY_MAX = 64 * 1024;

/** The route's class of an answer; a throw or an unknown class reads as `refused` (never `ok`). */
function classify(route: KeyRoute, status: number, errorBody: Buffer[] | null): AnswerClass {
  let body: unknown = null;
  if (errorBody && errorBody.length > 0) {
    try {
      body = JSON.parse(Buffer.concat(errorBody).toString('utf8'));
    } catch {
      body = null;
    }
  }
  try {
    const c = route.classifyAnswer(status, body);
    return (ANSWER_CLASSES as readonly string[]).includes(c) ? c : 'refused';
  } catch {
    return 'refused';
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

/**
 * `Proxy.start`'s model checks (plan-v0.7 §5): a rule and a binding go together (`model-unbound`);
 * never beside a seat listener (`model-with-seat`, inv-64); the rule's secret is usable
 * (`missing-secret`, naming no secret); the binding names the step and a key route.
 */
function modelStartProblems(
  plan: EgressPlan,
  secrets: Record<string, string>,
  model: ModelBinding | undefined,
  usable: (s: unknown) => boolean,
): Refusal[] {
  const out: Refusal[] = [];
  if (plan.model && plan.seat)
    out.push({ rule: EGRESS_PLAN_RULES.modelWithSeat, message: 'a model rule and a seat listener never share a run' });
  if (Boolean(plan.model) !== Boolean(model))
    out.push({ rule: EGRESS_PLAN_RULES.modelUnbound, message: 'a model rule and its binding go together' });
  if (plan.model && !usable(secrets[plan.model.secretRef]))
    out.push({ rule: EGRESS_PLAN_RULES.missingSecret, message: 'model: no usable secret for its secretRef' });
  if (plan.model && model) {
    const ok =
      typeof model.stepId === 'string' &&
      model.stepId.length > 0 &&
      model.stepId.length <= 128 &&
      (model.runId === null ||
        (typeof model.runId === 'string' && model.runId.length > 0 && model.runId.length <= 128)) &&
      model.route?.countsSpend === true &&
      typeof model.meter?.admit === 'function' &&
      typeof model.meter?.record === 'function';
    if (!ok)
      out.push({
        rule: EGRESS_PLAN_RULES.modelUnbound,
        message: 'model: the binding is not a step, a key route and a meter',
      });
  }
  return out;
}
