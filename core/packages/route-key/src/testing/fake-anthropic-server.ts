// An HTTP fake of the Anthropic Messages API, from its public docs (Messages, Streaming Messages,
// Errors, Message Batches, Token Counting). Loopback only; no real key, no network. It records every
// request (method, raw target, headers, body), answers JSON or SSE by the request's `stream` flag, and
// can be scripted to cut a stream, drop `usage`, name another model, report a fallback, send an
// `error` event mid-stream, answer any error status, or hold answers until released.
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  method: string;
  /** Raw request target, exactly as received. */
  target: string;
  /** Lower-case names. */
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface WireUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export type FakeBehaviour =
  | { kind: 'ok'; model?: string; usage?: Partial<WireUsage> }
  /** 2xx with no `usage` at all (JSON) or no usage on any event (SSE). */
  | { kind: 'missing-usage' }
  /** SSE: the server destroys the socket after `message_start` (or after the first content delta). */
  | { kind: 'cut'; after: 'message_start' | 'content' }
  /** SSE: sends `message_start`, then sends nothing more until the connection closes. */
  | { kind: 'stall' }
  /** SSE: an `error` event (overloaded) after `message_start`, then the stream ends. */
  | { kind: 'stream-error' }
  /** Answers with another model than the one asked. */
  | { kind: 'other-model'; model: string }
  /** Server-side fallback served the turn: a `fallback_message` iteration naming `model`. */
  | { kind: 'fallback'; model: string }
  | { kind: 'error'; status: number; type: string; message: string; errorCode?: string };

export const DEFAULT_USAGE: WireUsage = {
  input_tokens: 1200,
  output_tokens: 300,
  cache_read_input_tokens: 5000,
  cache_creation_input_tokens: 800,
};

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'request-id': 'req_fake' });
  res.end(JSON.stringify(body));
};

const apiError = (res: ServerResponse, status: number, type: string, message: string, errorCode?: string) =>
  json(res, status, {
    type: 'error',
    error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) },
    request_id: 'req_fake',
  });

function sse(res: ServerResponse, type: string, data: unknown, then?: () => void): void {
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`, then);
}

/** Destroys the socket once what was written has been flushed, so the client sees a cut, not a reset. */
function cutAfter(res: ServerResponse): () => void {
  return () => setTimeout(() => res.socket?.destroy(), 20);
}

export class FakeAnthropicServer {
  readonly requests: RecordedRequest[] = [];
  private script: FakeBehaviour[] = [];
  private fallback: FakeBehaviour = { kind: 'ok' };
  private held: Array<() => void> = [];
  private holding = false;
  private seq = 0;

  private constructor(
    private readonly server: Server,
    readonly validKey: string,
  ) {}

  /** Starts on 127.0.0.1, a free port. `validKey` is the only `x-api-key` answered with 200. */
  static async start(validKey: string): Promise<FakeAnthropicServer> {
    let fake: FakeAnthropicServer | undefined;
    const server = createServer((req, res) => {
      void fake?.handle(req, res);
    });
    fake = new FakeAnthropicServer(server, validKey);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return fake;
  }

  get url(): string {
    const a = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${a.port}`;
  }

  /** The next answers, in order; after them, `setDefault`'s (initially `ok`). */
  push(...b: FakeBehaviour[]): void {
    this.script.push(...b);
  }

  setDefault(b: FakeBehaviour): void {
    this.fallback = b;
  }

  /** Holds every `/v1/messages` answer until `release()`; requests are still recorded on arrival. */
  hold(): void {
    this.holding = true;
  }

  release(): void {
    this.holding = false;
    for (const go of this.held.splice(0)) go();
  }

  /** `/v1/messages` requests recorded so far. */
  messageCalls(): RecordedRequest[] {
    return this.requests.filter((r) => r.target.split('?')[0] === '/v1/messages');
  }

  async close(): Promise<void> {
    this.release();
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const target = req.url ?? '';
    this.requests.push({ method: req.method ?? '', target, headers: { ...req.headers }, body });

    const path = target.split('?')[0];
    if (req.headers['x-api-key'] !== this.validKey) {
      return apiError(res, 401, 'authentication_error', 'invalid x-api-key');
    }
    if (typeof req.headers['anthropic-version'] !== 'string') {
      return apiError(res, 400, 'invalid_request_error', 'anthropic-version: header is required');
    }
    if (req.method === 'POST' && path === '/v1/messages/batches') {
      // The danger the exact path guards against: accepted, no usage now, billed later.
      return json(res, 200, { id: 'msgbatch_fake', type: 'message_batch', processing_status: 'in_progress' });
    }
    if (req.method === 'POST' && path === '/v1/messages/count_tokens') {
      return json(res, 200, { input_tokens: 42 });
    }
    if (req.method !== 'POST' || path !== '/v1/messages') {
      return apiError(res, 404, 'not_found_error', 'Not found');
    }
    let parsed: { model?: unknown; stream?: unknown };
    try {
      parsed = JSON.parse(body) as typeof parsed;
    } catch {
      return apiError(res, 400, 'invalid_request_error', 'body: invalid JSON');
    }
    if (typeof parsed.model !== 'string') return apiError(res, 400, 'invalid_request_error', 'model: required');
    if (this.holding) await new Promise<void>((r) => this.held.push(r));
    const b = this.script.shift() ?? this.fallback;
    this.answer(res, b, parsed.model, parsed.stream === true);
  }

  private answer(res: ServerResponse, b: FakeBehaviour, asked: string, stream: boolean): void {
    if (b.kind === 'error') {
      apiError(res, b.status, b.type, b.message, b.errorCode);
      return;
    }
    const id = `msg_fake_${++this.seq}`;
    const model =
      b.kind === 'other-model' || b.kind === 'fallback' ? b.model : b.kind === 'ok' && b.model ? b.model : asked;
    const usage: WireUsage = { ...DEFAULT_USAGE, ...(b.kind === 'ok' ? b.usage : {}) };
    const iterations =
      b.kind === 'fallback'
        ? [
            { type: 'message', model: asked, input_tokens: 10, output_tokens: 0 },
            { type: 'fallback_message', model: b.model, ...usage },
          ]
        : undefined;
    const content = [{ type: 'text', text: 'Hello from the fake.' }];

    if (!stream) {
      const msg: Record<string, unknown> = {
        id,
        type: 'message',
        role: 'assistant',
        model,
        content,
        stop_reason: 'end_turn',
        stop_sequence: null,
      };
      if (b.kind !== 'missing-usage') msg.usage = iterations ? { ...usage, iterations } : usage;
      json(res, 200, msg);
      return;
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': 'req_fake' });
    const startUsage =
      b.kind === 'missing-usage'
        ? undefined
        : {
            input_tokens: usage.input_tokens,
            cache_read_input_tokens: usage.cache_read_input_tokens,
            cache_creation_input_tokens: usage.cache_creation_input_tokens,
            output_tokens: 1,
          };
    const start = {
      type: 'message_start',
      message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: startUsage },
    };
    if (b.kind === 'cut' && b.after === 'message_start') {
      sse(res, 'message_start', start, cutAfter(res));
      return;
    }
    sse(res, 'message_start', start);
    if (b.kind === 'stall') return;
    if (b.kind === 'stream-error') {
      sse(res, 'error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
      res.end();
      return;
    }
    sse(res, 'content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    });
    sse(res, 'ping', { type: 'ping' });
    const delta = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'Hello from the fake.' },
    };
    if (b.kind === 'cut') {
      sse(res, 'content_block_delta', delta, cutAfter(res));
      return;
    }
    sse(res, 'content_block_delta', delta);
    sse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
    const deltaUsage =
      b.kind === 'missing-usage'
        ? undefined
        : { output_tokens: usage.output_tokens, ...(iterations ? { iterations } : {}) };
    sse(res, 'message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      ...(deltaUsage ? { usage: deltaUsage } : {}),
    });
    sse(res, 'message_stop', { type: 'message_stop' });
    res.end();
  }
}
