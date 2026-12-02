// An HTTP fake of Presidio's Analyzer and Anonymizer REST services, written from their public
// docs and app sources (presidio-analyzer/app.py, presidio-anonymizer/app.py; links in
// core/.build/notes/ahead-v1x-presidio.md). One server answers both route sets, as the real two
// containers would on two ports. Test code only.
//
// Mirrored behaviour:
// - GET  /health            → 200 text "Presidio Analyzer service is up" (both roles answer it).
// - POST /analyze           → JSON list of {entity_type, start, end, score, analysis_explanation,
//                             recognition_metadata}, offsets in CODE POINTS (Python str); filtered by
//                             `entities` and `score_threshold`; missing text → 500 {"error": "No text provided"},
//                             missing language → 500 {"error": "No language provided"}.
// - GET  /supportedentities → JSON list of entity names for ?language=.
// - POST /anonymize         → {text, items: [{start, end, entity_type, text, operator}]}; operators
//                             `replace` (default new_value `<ENTITY_TYPE>`) and `redact`; others → 422.
// Overrides let a test make any route misbehave (status, raw body, hang, redirect, reset, huge).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

export interface FakeRecognizer {
  readonly entity: string;
  readonly pattern: RegExp;
  readonly score: number;
}

export const DEFAULT_RECOGNIZERS: readonly FakeRecognizer[] = [
  {
    entity: 'PERSON',
    pattern: /(?<![\p{L}\p{N}])(?:John Smith|Jane Doe|Alice|Bob|Zoë Ångström|Ольга Петрова)(?![\p{L}\p{N}])/gu,
    score: 0.85,
  },
  { entity: 'LOCATION', pattern: /\b(?:Berlin|Paris|Main Street)\b/g, score: 0.85 },
  { entity: 'NRP', pattern: /\b(?:Norwegian|Brazilian)\b/g, score: 0.85 },
  { entity: 'DATE_TIME', pattern: /\b(?:yesterday|tomorrow)\b/g, score: 0.85 },
  { entity: 'US_SSN', pattern: /\b\d{3}-\d{2}-\d{4}\b/g, score: 0.5 },
  { entity: 'IBAN_CODE', pattern: /\bDE\d{20}\b/g, score: 1 },
];

export const SUPPORTED_ENTITIES = [
  'PERSON',
  'LOCATION',
  'NRP',
  'DATE_TIME',
  'US_SSN',
  'IBAN_CODE',
  'EMAIL_ADDRESS',
  'PHONE_NUMBER',
  'CREDIT_CARD',
  'IP_ADDRESS',
];

export type FakeRoute = 'health' | 'analyze' | 'supportedentities' | 'anonymize';

export type FakeBehaviour =
  | { readonly kind: 'status'; readonly status: number; readonly body?: string }
  | { readonly kind: 'raw'; readonly body: string | Buffer; readonly contentType?: string }
  | { readonly kind: 'hang' }
  | { readonly kind: 'hang-mid-body' }
  | { readonly kind: 'redirect'; readonly status: number; readonly location: string }
  | { readonly kind: 'reset' }
  | { readonly kind: 'huge'; readonly bytes: number }
  /** Replace the computed JSON answer with this value (a malicious or buggy service). */
  | { readonly kind: 'json'; readonly value: unknown }
  /** Compute the real answer, then change it. */
  | { readonly kind: 'transform'; readonly fn: (computed: unknown, request: unknown) => unknown };

export interface FakeRequest {
  readonly route: string;
  readonly method: string;
  readonly body: unknown;
  readonly rawBody: string;
}

/** Code-point offset of UTF-16 index `i` in `s` (what Python would report). */
function cpOffset(s: string, i: number): number {
  return [...s.slice(0, i)].length;
}

export class PresidioFake {
  readonly requests: FakeRequest[] = [];
  #server: Server | undefined;
  #sockets = new Set<Socket>();
  #behaviours = new Map<FakeRoute, FakeBehaviour[]>();
  #sticky = new Map<FakeRoute, FakeBehaviour>();
  #recognizers: readonly FakeRecognizer[];

  constructor(recognizers: readonly FakeRecognizer[] = DEFAULT_RECOGNIZERS) {
    this.#recognizers = recognizers;
  }

  /** Base URL, e.g. `http://127.0.0.1:41234`. */
  url = '';

  async start(): Promise<string> {
    const server = createServer((req, res) => {
      this.#handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
      });
    });
    server.on('connection', (s) => {
      this.#sockets.add(s);
      s.on('close', () => this.#sockets.delete(s));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    this.#server = server;
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    for (const s of this.#sockets) s.destroy();
    await new Promise<void>((resolve) => (this.#server ? this.#server.close(() => resolve()) : resolve()));
  }

  /** The next call to `route` behaves this way (queued, one per call). */
  once(route: FakeRoute, b: FakeBehaviour): this {
    const q = this.#behaviours.get(route) ?? [];
    q.push(b);
    this.#behaviours.set(route, q);
    return this;
  }

  /** Every call to `route` behaves this way until `reset()`. */
  always(route: FakeRoute, b: FakeBehaviour): this {
    this.#sticky.set(route, b);
    return this;
  }

  reset(): void {
    this.#behaviours.clear();
    this.#sticky.clear();
    this.requests.length = 0;
  }

  callsTo(route: string): FakeRequest[] {
    return this.requests.filter((r) => r.route === route);
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url ?? '/', 'http://fake');
    const route = url.pathname.replace(/^\/+/, '');
    let body: unknown;
    try {
      body = rawBody ? JSON.parse(rawBody) : undefined;
    } catch {
      body = undefined;
    }
    this.requests.push({ route, method: req.method ?? '', body, rawBody });

    const known = ['health', 'analyze', 'supportedentities', 'anonymize'] as const;
    const r = (known as readonly string[]).includes(route) ? (route as FakeRoute) : undefined;
    const b = r ? (this.#behaviours.get(r)?.shift() ?? this.#sticky.get(r)) : undefined;

    if (b && b.kind !== 'transform' && b.kind !== 'json') return this.#misbehave(b, req, res);
    if (!r) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not Found</h1>');

    const answer = this.#answer(r, req.method ?? '', body, url);
    if (answer.status !== 200 || typeof answer.value === 'string') {
      const text = typeof answer.value === 'string' ? answer.value : JSON.stringify(answer.value);
      const type = typeof answer.value === 'string' ? 'text/plain' : 'application/json';
      return void res.writeHead(answer.status, { 'content-type': type }).end(text);
    }
    let value = answer.value;
    if (b?.kind === 'json') value = b.value;
    if (b?.kind === 'transform') value = b.fn(value, body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  }

  #misbehave(b: FakeBehaviour, req: IncomingMessage, res: ServerResponse): void {
    switch (b.kind) {
      case 'status':
        res.writeHead(b.status, { 'content-type': 'application/json' }).end(b.body ?? '');
        return;
      case 'raw':
        res.writeHead(200, { 'content-type': b.contentType ?? 'application/json' }).end(b.body);
        return;
      case 'hang':
        return; // never answer; stop() destroys the socket
      case 'hang-mid-body':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('[{"entity_type": "PERSON", ');
        return;
      case 'redirect':
        res.writeHead(b.status, { location: b.location }).end();
        return;
      case 'reset':
        req.socket.destroy();
        return;
      case 'huge': {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('[');
        const chunk = `${JSON.stringify({ entity_type: 'PERSON', start: 0, end: 1, score: 1 })},`;
        let sent = 0;
        const pump = () => {
          while (sent < b.bytes) {
            sent += chunk.length;
            if (!res.write(chunk)) return void res.once('drain', pump);
          }
          res.end('{"entity_type":"PERSON","start":0,"end":1,"score":1}]');
        };
        res.on('error', () => undefined);
        pump();
        return;
      }
      default:
        return;
    }
  }

  #answer(route: FakeRoute, method: string, body: unknown, url: URL): { status: number; value: unknown } {
    if (route === 'health') {
      if (method !== 'GET') return { status: 405, value: { error: 'Method Not Allowed' } };
      return { status: 200, value: 'Presidio Analyzer service is up' };
    }
    if (route === 'supportedentities') {
      const lang = url.searchParams.get('language') ?? 'en';
      return { status: 200, value: lang === 'en' ? SUPPORTED_ENTITIES : [] };
    }
    if (route === 'analyze') return this.#analyze(body);
    return this.#anonymize(body);
  }

  #analyze(body: unknown): { status: number; value: unknown } {
    const b = (body ?? {}) as { text?: unknown; language?: unknown; entities?: unknown; score_threshold?: unknown };
    if (typeof b.text !== 'string' || b.text === '') return { status: 500, value: { error: 'No text provided' } };
    if (typeof b.language !== 'string' || b.language === '') {
      return { status: 500, value: { error: 'No language provided' } };
    }
    const wanted = Array.isArray(b.entities) ? new Set(b.entities as string[]) : undefined;
    const threshold = typeof b.score_threshold === 'number' ? b.score_threshold : 0;
    const out: unknown[] = [];
    for (const rec of this.#recognizers) {
      if (wanted && !wanted.has(rec.entity)) continue;
      if (rec.score < threshold) continue;
      rec.pattern.lastIndex = 0;
      for (const m of b.text.matchAll(rec.pattern)) {
        const i = m.index ?? 0;
        out.push({
          entity_type: rec.entity,
          start: cpOffset(b.text, i),
          end: cpOffset(b.text, i + m[0].length),
          score: rec.score,
          analysis_explanation: null,
          recognition_metadata: { recognizer_name: 'FakeRecognizer', recognizer_identifier: `fake-${rec.entity}` },
        });
      }
    }
    return { status: 200, value: out };
  }

  #anonymize(body: unknown): { status: number; value: unknown } {
    const b = body as
      | {
          text?: unknown;
          anonymizers?: Record<string, { type?: string; new_value?: string }>;
          analyzer_results?: { entity_type: string; start: number; end: number }[];
        }
      | undefined;
    if (!b || typeof b !== 'object') return { status: 400, value: { error: 'Invalid request json' } };
    const text = typeof b.text === 'string' ? b.text : '';
    const results = [...(b.analyzer_results ?? [])].sort((x, y) => x.start - y.start);
    const ops = b.anonymizers ?? {};
    const cps = [...text];
    let out = '';
    let cursor = 0;
    const items: unknown[] = [];
    for (const r of results) {
      const op = ops[r.entity_type] ?? ops.DEFAULT ?? { type: 'replace' };
      let value: string;
      if (op.type === 'replace') value = op.new_value ?? `<${r.entity_type}>`;
      else if (op.type === 'redact') value = '';
      else return { status: 422, value: { error: `Invalid operator type '${op.type}'` } };
      out += cps.slice(cursor, r.start).join('');
      const start = [...out].length;
      out += value;
      items.push({ start, end: start + [...value].length, entity_type: r.entity_type, text: value, operator: op.type });
      cursor = r.end;
    }
    out += cps.slice(cursor).join('');
    return { status: 200, value: { text: out, items } };
  }
}
