// An HTTP fake of OpenRouter's Anthropic Messages endpoint, built from its public docs (no
// account, no network): POST /api/v1/messages with `Authorization: Bearer <key>` (S-489), the
// Messages answer shape and stream events, and OpenRouter's error statuses (401 bad key, 402 no
// credit, 403 key limit, 404 no endpoint). It records every call, on any path, with what it
// answered (status, JSON or stream, whole, cut or dropped), so tests can prove what reached it and
// what never did. It can answer as another provider or model (drift), cut a stream before its last
// usage event, drop the connection before any answer, and report its own `usage.cost` (which the
// factory must ignore). Loopback only.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  method: string;
  path: string;
  /** Lower-case names. */
  headers: Record<string, string>;
  body: string;
  /** What the fake answered. */
  answer?: RecordedAnswer;
}

export interface RecordedAnswer {
  /** 0: the connection was dropped before any status line. */
  status: number;
  stream: boolean;
  ended: 'whole' | 'cut' | 'dropped';
}

export interface FakeUsage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** What the next answer on the messages path does. Unscripted calls answer `ok`. */
export type FakeAnswer =
  | {
      kind: 'ok';
      /** Defaults to the request's model. */
      model?: string;
      /** Defaults to the fake's provider (`Anthropic`). `null` leaves it out. */
      provider?: string | null;
      /** `null`: a 2xx with no usage. */
      usage?: FakeUsage | null;
      /** OpenRouter's own cost figure; never used for dollars. */
      cost?: number;
      /** Stream only: end the body after `message_start` and a content delta. */
      cut?: boolean;
    }
  | { kind: 'status'; status: number; message?: string }
  /** The connection is destroyed before any answer: the proxy sees no status (0). */
  | { kind: 'drop' };

export interface FakeOpenRouterOptions {
  /** Keys the fake accepts. Any other bearer gets 401. */
  keys: string[];
  /** The upstream the fake names in answers. */
  provider?: string;
  /** Models with an endpoint; any other gets 404. Defaults to any model. */
  models?: string[];
}

const DEFAULT_USAGE: FakeUsage = { input: 1200, output: 340, cacheRead: 800, cacheWrite: 100 };

export class FakeOpenRouter {
  readonly requests: RecordedRequest[] = [];
  private readonly script: FakeAnswer[] = [];
  private server: Server | null = null;
  private credit = true;
  private keyLimitReached = false;
  url = '';

  constructor(private readonly opts: FakeOpenRouterOptions) {}

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const port = (this.server.address() as AddressInfo).port;
    this.url = `http://127.0.0.1:${port}`;
    return this;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  /** Queue answers for the next calls on the messages path. */
  next(...answers: FakeAnswer[]): void {
    this.script.push(...answers);
  }

  /** Zero credit: every call answers 402. */
  setCredit(has: boolean): void {
    this.credit = has;
  }

  /** The key's limit is met: every call answers 403. */
  setKeyLimitReached(reached: boolean): void {
    this.keyLimitReached = reached;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
    }
    const path = req.url ?? '/';
    const entry: RecordedRequest = { method: req.method ?? '', path, headers, body };
    this.requests.push(entry);
    // Every answer goes through `json`, `error` or `stream`, which record it on `entry`.
    res.on('close', () => {
      if (!entry.answer) entry.answer = { status: 0, stream: false, ended: 'dropped' };
    });
    const json = (status: number, b: unknown) => {
      entry.answer = { status, stream: false, ended: 'whole' };
      this.json(res, status, b);
    };
    const error = (status: number, message: string) => {
      entry.answer = { status, stream: false, ended: 'whole' };
      this.error(res, status, message);
    };

    if (req.method !== 'POST' || path.split('?')[0] !== '/api/v1/messages') {
      // Other OpenRouter endpoints exist; the fake answers them blandly so a test can see a key arrive there.
      return json(200, { data: [] });
    }
    const auth = headers.authorization ?? '';
    const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!this.opts.keys.includes(key)) return error(401, 'No auth credentials found');
    if (!this.credit) return error(402, 'Insufficient credits');
    if (this.keyLimitReached) return error(403, 'Key limit exceeded');

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return error(400, 'Invalid JSON');
    }
    const asked = typeof parsed.model === 'string' ? parsed.model : '';
    if (this.opts.models && !this.opts.models.includes(asked)) {
      return error(404, 'No endpoints found for this model');
    }

    const a = this.script.shift() ?? { kind: 'ok' };
    if (a.kind === 'drop') {
      entry.answer = { status: 0, stream: parsed.stream === true, ended: 'dropped' };
      res.socket?.destroy();
      return;
    }
    if (a.kind === 'status') return error(a.status, a.message ?? 'Error');
    const model = a.model ?? asked;
    const provider = a.provider === undefined ? (this.opts.provider ?? 'Anthropic') : a.provider;
    const usage = a.usage === undefined ? DEFAULT_USAGE : a.usage;
    if (parsed.stream === true) {
      entry.answer = { status: 200, stream: true, ended: a.cut === true ? 'cut' : 'whole' };
      return this.stream(res, model, provider, usage, a.cut === true);
    }

    const msg: Record<string, unknown> = {
      id: 'msg_fake_1',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: 'done' }],
      stop_reason: 'end_turn',
    };
    if (provider !== null) msg.provider = provider;
    if (usage !== null) {
      msg.usage = {
        input_tokens: usage.input,
        output_tokens: usage.output,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        cache_creation_input_tokens: usage.cacheWrite ?? 0,
        ...(a.cost === undefined ? {} : { cost: a.cost }),
      };
    }
    return json(200, msg);
  }

  private stream(
    res: ServerResponse,
    model: string,
    provider: string | null,
    usage: FakeUsage | null,
    cut: boolean,
  ): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = (type: string, data: Record<string, unknown>): void => {
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    };
    const message: Record<string, unknown> = {
      id: 'msg_fake_1',
      type: 'message',
      role: 'assistant',
      model,
      content: [],
    };
    if (provider !== null) message.provider = provider;
    if (usage !== null) {
      message.usage = {
        input_tokens: usage.input,
        output_tokens: 1,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        cache_creation_input_tokens: usage.cacheWrite ?? 0,
      };
    }
    send('message_start', { message });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done' } });
    if (cut) {
      res.end();
      return;
    }
    send('content_block_stop', { index: 0 });
    send('message_delta', {
      delta: { stop_reason: 'end_turn' },
      ...(usage === null ? {} : { usage: { output_tokens: usage.output } }),
    });
    send('message_stop', {});
    res.end();
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }

  private error(res: ServerResponse, status: number, message: string): void {
    this.json(res, status, { error: { code: status, message } });
  }
}
