// A test-only stand-in for v0.7's proxy (V7-4 owns the real one): it applies a `ModelRule` the
// way plan-v0.7 3.1 and 3.2 describe, so this package can prove inv-62 and inv-65 over real HTTP
// against the fake. Exact method and path or 403 (nothing forwarded, no key); the route's
// `filterRequest`; the key added from `secrets[rule.secretRef]` on the bound call only; the
// answer read, recorded, priced and checked for drift. Loopback only.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type PricedCall, priceCall, toUsageRecord } from '../accounting.js';
import type { KeyModelRoute, ModelRule, PriceTable, UsageRecord } from '../proposed-contract.js';

export interface ProxiedCall {
  record: UsageRecord;
  asked: string;
  drift: boolean;
  price: PricedCall;
}

export class SimProxy {
  readonly calls: ProxiedCall[] = [];
  /** Status the sandbox saw for each request, in order. */
  readonly answered: number[] = [];
  private server: Server | null = null;
  private seq = 0;
  url = '';

  constructor(
    private readonly route: KeyModelRoute,
    private readonly rule: ModelRule,
    private readonly upstream: string,
    private readonly secrets: Readonly<Record<string, string>>,
    private readonly prices: PriceTable,
    private readonly ids: { runId: string | null; stepId: string },
  ) {}

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  private reply(res: ServerResponse, status: number, contentType: string, body: string): void {
    this.answered.push(status);
    res.writeHead(status, { 'content-type': contentType, 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const method = req.method ?? '';
    const path = req.url ?? '/';
    const bare = path.split(/[?#]/)[0] ?? path;
    // The bound rule: exact method and path, never a prefix. Anything else gets no key and goes nowhere.
    if (!(this.rule.methods as string[]).includes(method) || !this.rule.paths.includes(bare)) {
      return this.reply(res, 403, 'application/json', '{"error":"not bound"}');
    }
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }
    const f = this.route.filterRequest({ method, path, headers, body });
    if (!f.ok) return this.reply(res, f.status, 'application/json', JSON.stringify({ error: f.reason }));

    const key = this.secrets[this.rule.secretRef];
    if (key === undefined) return this.reply(res, 503, 'application/json', '{"error":"no secret"}');
    const out = { ...f.headers };
    for (const s of this.rule.strip) delete out[s];
    out[this.rule.header] = `${this.rule.valuePrefix}${key}`;

    const asked = (JSON.parse(f.body) as { model: string }).model;
    const seq = ++this.seq;
    const r = await fetch(`${this.upstream}${path}`, { method, headers: out, body: f.body });
    const contentType = r.headers.get('content-type') ?? '';
    const text = await r.text();
    const answer = this.route.readAnswer({ status: r.status, contentType, body: text });
    const record = toUsageRecord({ ...this.ids, seq }, r.status, answer, this.rule.mode);
    const drift = !this.route.checkAnswer(asked, record);
    this.calls.push({ record, asked, drift, price: priceCall(record, this.prices, this.rule.mode) });
    if (drift) return this.reply(res, 502, 'application/json', '{"error":"drift"}');
    return this.reply(res, r.status, contentType, text);
  }
}
