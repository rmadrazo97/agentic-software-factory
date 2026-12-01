// A minimal forward proxy that applies one `ModelRule` the way `packages/proxy`'s `NodeProxy` will
// (V7-4), so the route is proven end to end on the HTTP fake: key only on the bound host, method and
// exact path; inbound credentials stripped; admit before forwarding (failing closed); one record per
// call, from the answer as it streams, including a stream either side cut. Run and step IDs are this
// proxy's own configuration (the rendered config), never taken from the request. Test code only.
import { once } from 'node:events';
import { createServer, type IncomingMessage, request, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { KeyModelRoute, Meter, ModelRefusal, ModelRule, UsageRecord } from '../proposed-contract.js';
import { decide } from '../rules.js';
import { toUsageRecord } from '../usage.js';

export interface RuleProxyOptions {
  route: KeyModelRoute;
  rule: ModelRule;
  /** The key, as the proxy reads it from its SDS file. */
  secret: string;
  meter: Meter;
  /** The fake upstream origin (`http://127.0.0.1:port`) standing in for the model host. */
  upstream: string;
  ids: { runId: string | null; stepId: string };
  /** The service's kill path on a cap refusal or drift (plan 3.2). */
  onEndStep?: (reason: ModelRefusal) => void;
}

export interface ProxyEvent {
  kind: 'refused' | 'forwarded' | 'drift';
  why: string;
  record?: UsageRecord;
}

const deny = (res: ServerResponse, status: number, why: string) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type: 'proxy_refused', message: why } }));
};

export class RuleProxy {
  readonly events: ProxyEvent[] = [];
  private readonly pendingRecords = new Set<Promise<void>>();

  private constructor(
    private readonly server: Server,
    private readonly o: RuleProxyOptions,
  ) {}

  static async start(o: RuleProxyOptions): Promise<RuleProxy> {
    let p: RuleProxy | undefined;
    const server = createServer((req, res) => {
      void p?.handle(req, res).catch(() => {
        if (!res.headersSent) deny(res, 502, 'proxy error');
        else res.destroy();
      });
    });
    p = new RuleProxy(server, o);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return p;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Waits until every call has been recorded. */
  async settled(): Promise<void> {
    while (this.pendingRecords.size > 0) await Promise.all([...this.pendingRecords]);
  }

  async close(): Promise<void> {
    await this.settled();
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private refuse(res: ServerResponse, status: number, why: string): void {
    this.events.push({ kind: 'refused', why });
    deny(res, status, why);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { rule, route, meter, ids } = this.o;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);

    const d = decide(
      rule,
      { method: req.method ?? '', host: req.headers.host ?? '', target: req.url ?? '', headers: req.headers },
      this.o.secret,
    );
    if (!d.ok) return this.refuse(res, d.status, `not-bound:${d.why}`);

    let asked: string | null = null;
    if (d.metered && rule.mode === 'usage') {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        parsed = null;
      }
      const c = route.checkRequest(parsed);
      if (!c.ok) return this.refuse(res, 403, c.reason);
      asked = c.model;
    }

    let seq = 0;
    if (d.metered) {
      let a: Awaited<ReturnType<Meter['admit']>>;
      try {
        a = await meter.admit(ids.stepId);
      } catch {
        return this.refuse(res, 403, 'meter-unavailable'); // fail closed
      }
      if (!a.ok) {
        if (a.reason !== 'open-calls') this.o.onEndStep?.(a.reason);
        return this.refuse(res, a.reason === 'open-calls' ? 429 : 403, a.reason);
      }
      seq = a.seq;
    }

    const u = new URL(this.o.upstream);
    const headers = { ...d.headers, host: u.host, 'content-length': String(body.length) };
    const up = request({ host: u.hostname, port: u.port, method: req.method, path: req.url, headers });
    let status = 0;
    let reader: ReturnType<KeyModelRoute['usageReader']> | null = null;
    let finished = false;
    let done!: () => void;
    const recorded = new Promise<void>((r) => {
      done = r;
    });
    this.pendingRecords.add(recorded);
    const finish = () => {
      if (finished) return;
      finished = true;
      if (!d.metered) {
        this.events.push({ kind: 'forwarded', why: 'unmetered' });
        this.pendingRecords.delete(recorded);
        done();
        return;
      }
      const reading = reader ? reader.finish() : null;
      const rec = toUsageRecord({ ...ids, seq }, status, reading, rule.mode);
      const drift = asked !== null && status >= 200 && status < 300 && !route.checkAnswer(asked, rec);
      this.events.push({ kind: drift ? 'drift' : 'forwarded', why: String(status), record: rec });
      if (drift) this.o.onEndStep?.('drift');
      void meter.record(rec).finally(() => {
        this.pendingRecords.delete(recorded);
        done();
      });
    };

    up.on('response', (ur) => {
      status = ur.statusCode ?? 0;
      reader = rule.mode === 'usage' ? route.usageReader(ur.headers['content-type']) : null;
      res.writeHead(status, ur.headers);
      ur.on('data', (c: Buffer) => {
        reader?.push(c);
        res.write(c);
      });
      ur.on('end', () => {
        res.end();
        finish();
      });
      ur.on('error', () => {
        res.destroy();
        finish();
      });
      ur.on('close', () => {
        if (!ur.complete) res.destroy();
        finish();
      });
    });
    up.on('error', () => {
      if (!res.headersSent) deny(res, 502, 'upstream error');
      else res.destroy();
      finish();
    });
    // The client cut the stream: stop the upstream call and record what was read (incomplete).
    res.on('close', () => {
      if (!finished) {
        up.destroy();
        finish();
      }
    });
    up.end(body);
  }
}
