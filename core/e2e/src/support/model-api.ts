// v0.7 (plan-v0.7 §9): a fake model API for the key-route scenarios, on loopback only. It answers the
// Messages API as Anthropic (`POST /v1/messages`) or OpenRouter (`POST /api/v1/messages`) does, with
// usage counts, and records every request it gets (method, path, headers, body) so a scenario can
// prove what reached the model host: the key only on the bound path, no sandbox header, no
// `provider` fallback list. It never holds a real key: the one it accepts is the scenario's canary,
// and any other credential is answered 401, as the real API answers a subscription token sent as a
// key (spike KR-1). The proxy reaches it through its resolver table (`world.ts`): no test opens a
// socket to a real model host.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ModelCallSeen {
  method: string;
  path: string;
  headers: Record<string, string>;
  /** The parsed JSON body, or null. */
  body: Record<string, unknown> | null;
  status: number;
}

/** One answer the next call gets instead of the default 200. */
export interface ScriptedAnswer {
  status?: number;
  /** The model the answer names (default: the asked one). */
  model?: string;
  /** OpenRouter: the provider the answer names (default `answersAs`). */
  provider?: string;
}

export interface FakeModelApiOptions {
  /** `anthropic`: `x-api-key`, no provider named. `openrouter`: `Authorization: Bearer`, a provider named. */
  kind: 'anthropic' | 'openrouter';
  /** The one key the API accepts (the scenario's canary). */
  key: string;
  /** OpenRouter: how an answer names its upstream (the route's `upstream.answersAs`). */
  answersAs?: string;
  /** Tokens each answer reports (default 100 in, 20 out, no cache). */
  usage?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
}

export const ANTHROPIC_MESSAGES_PATH = '/v1/messages';
export const OPENROUTER_MESSAGES_PATH = '/api/v1/messages';

export class FakeModelApi {
  readonly calls: ModelCallSeen[] = [];
  private readonly queue: ScriptedAnswer[] = [];
  /** Every later answer, after the queue (null: 200). */
  always: ScriptedAnswer | null = null;
  private server: Server | null = null;
  port = 0;

  constructor(readonly o: FakeModelApiOptions) {}

  /** The next calls' answers, in order. */
  answer(...a: ScriptedAnswer[]): void {
    this.queue.push(...a);
  }

  async start(): Promise<number> {
    const server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    return this.port;
  }

  async close(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  /** Calls on the metered path (the only ones the proxy may send). */
  messages(): ModelCallSeen[] {
    const path = this.o.kind === 'anthropic' ? ANTHROPIC_MESSAGES_PATH : OPENROUTER_MESSAGES_PATH;
    return this.calls.filter((c) => c.path.split('?')[0] === path);
  }

  private credentialOf(h: Record<string, string>): string | null {
    if (this.o.kind === 'anthropic') return h['x-api-key'] ?? null;
    const auth = h.authorization ?? '';
    return auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    let body: Record<string, unknown> | null = null;
    try {
      const j: unknown = JSON.parse(text);
      body = typeof j === 'object' && j !== null && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
    } catch {
      body = null;
    }
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
    const seen: ModelCallSeen = { method: req.method ?? '', path: req.url ?? '', headers, body, status: 0 };
    this.calls.push(seen);
    const send = (status: number, json: unknown) => {
      seen.status = status;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const error = (status: number, type: string) => send(status, { type: 'error', error: { type, message: type } });
    if (this.credentialOf(headers) !== this.o.key) return error(401, 'authentication_error');
    const scripted = this.queue.shift() ?? this.always ?? {};
    const status = scripted.status ?? 200;
    if (status < 200 || status > 299) return error(status, status === 403 ? 'permission_error' : 'api_error');
    const u = this.o.usage ?? { input: 100, output: 20 };
    const model = scripted.model ?? (typeof body?.model === 'string' ? body.model : 'unknown');
    send(status, {
      id: 'msg_e2e',
      type: 'message',
      role: 'assistant',
      model,
      ...(this.o.kind === 'openrouter' ? { provider: scripted.provider ?? this.o.answersAs ?? 'Anthropic' } : {}),
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      usage: {
        input_tokens: u.input,
        output_tokens: u.output,
        cache_read_input_tokens: u.cacheRead ?? 0,
        cache_creation_input_tokens: u.cacheWrite ?? 0,
      },
    });
  }
}
