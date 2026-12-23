// The real `E2bClient`: `fetch` against the E2B control plane and each sandbox's envd.
// Control plane: REST + JSON, `X-API-Key`. envd: Connect protocol (JSON codec) for processes,
// REST for files; `X-Access-Token` (secure sandboxes) and the user as HTTP Basic auth.
// Errors are `E2bApiError` with fixed text: no body, URL, header or token ever enters one.
import {
  E2bApiError,
  type E2bClient,
  type E2bCreated,
  type E2bCreateRequest,
  type E2bListed,
  type E2bTemplate,
  type EnvdConn,
  type ProcessEvent,
  type ProcessSpec,
  type VmUser,
} from './client.js';

/** envd's port inside every E2B sandbox. */
export const ENVD_PORT = 49983;

export interface HttpE2bClientOptions {
  /** Control-plane base URL (E2B Embed on the KVM host; spike RT-1b fixes how it is reached). */
  apiUrl: string;
  /** Only when the deployment needs one (spike RT-1a). Sent to the control plane, nowhere else. */
  apiKey?: string;
  /** envd base URL of one sandbox (`deploy.sandbox.envdUrl`: one URL for all). Default `https://49983-<id>.<domain>`. */
  envdUrl?: (sandboxId: string, domain: string | null) => string;
  /** Per control-plane and unary envd request. Default 30 s. */
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
}

const CONNECT_END_STREAM = 0x02;

/** One Connect envelope: flags byte, big-endian length, JSON payload. */
export function connectEnvelope(flags: number, message: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(5);
  head.writeUInt8(flags, 0);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

/** Splits a Connect stream into envelopes; `rest` is an incomplete tail. */
export function readEnvelopes(buf: Buffer): { messages: { flags: number; body: unknown }[]; rest: Buffer } {
  const messages: { flags: number; body: unknown }[] = [];
  let off = 0;
  while (buf.length - off >= 5) {
    const flags = buf.readUInt8(off);
    const len = buf.readUInt32BE(off + 1);
    if (buf.length - off - 5 < len) break;
    const raw = buf.subarray(off + 5, off + 5 + len).toString('utf8');
    messages.push({ flags, body: JSON.parse(raw) as unknown });
    off += 5 + len;
  }
  return { messages, rest: buf.subarray(off) };
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** One `StartResponse.event` (protobuf JSON: zero values may be absent) → a `ProcessEvent`, or null (keepalive). */
export function parseProcessEvent(body: unknown): ProcessEvent | null {
  const ev = obj(obj(body)?.event);
  if (!ev) throw new E2bApiError(502, 'process event');
  const start = obj(ev.start);
  if (start) return { type: 'start', pid: Number(start.pid ?? 0) };
  const data = obj(ev.data);
  if (data) {
    if (typeof data.stdout === 'string') return { type: 'stdout', data: Buffer.from(data.stdout, 'base64') };
    if (typeof data.stderr === 'string') return { type: 'stderr', data: Buffer.from(data.stderr, 'base64') };
    return null;
  }
  const end = obj(ev.end);
  if (end) {
    return {
      type: 'end',
      exitCode: Number(end.exitCode ?? 0),
      exited: end.exited === true,
      status: str(end.status) ?? '',
    };
  }
  return null;
}

export class HttpE2bClient implements E2bClient {
  private readonly apiUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly o: HttpE2bClientOptions) {
    const u = new URL(o.apiUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('e2b apiUrl must be http(s)');
    if (u.username || u.password) throw new Error('e2b apiUrl must not carry credentials');
    this.apiUrl = o.apiUrl.replace(/\/+$/, '');
    this.fetchFn = o.fetch ?? fetch;
    this.timeoutMs = o.requestTimeoutMs ?? 30_000;
  }

  private async call(op: string, path: string, init: RequestInit & { okStatuses?: number[] }): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.o.apiKey) headers.set('X-API-Key', this.o.apiKey);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.apiUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
        // Review m6: never follow a redirect (fetch keeps custom headers: the key, envd's token).
        redirect: 'error',
      });
    } catch {
      throw new E2bApiError(0, op);
    }
    if (!(init.okStatuses ?? [200]).includes(res.status)) {
      await res.body?.cancel().catch(() => {});
      throw new E2bApiError(res.status, op);
    }
    return res;
  }

  private async json(op: string, res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch {
      throw new E2bApiError(0, op);
    }
  }

  async listTemplates(): Promise<E2bTemplate[]> {
    const res = await this.call('list templates', '/templates', { method: 'GET' });
    const body = await this.json('list templates', res);
    if (!Array.isArray(body)) throw new E2bApiError(502, 'list templates');
    const out: E2bTemplate[] = [];
    for (const t of body) {
      const o = obj(t);
      const templateID = str(o?.templateID);
      const buildID = str(o?.buildID);
      if (!o || !templateID || !buildID) continue;
      const aliases = Array.isArray(o.aliases) ? o.aliases.filter((a): a is string => typeof a === 'string') : [];
      out.push({ templateID, buildID, aliases });
    }
    return out;
  }

  async createSandbox(req: E2bCreateRequest): Promise<E2bCreated> {
    const res = await this.call('create sandbox', '/sandboxes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      okStatuses: [200, 201, 400],
    });
    if (res.status === 400) {
      // E2B's text is matched, never kept: only which of its limits it named leaves this function.
      const message = str(obj(await res.json().catch(() => null))?.message) ?? '';
      const lifetime = /^Timeout cannot be greater than \d+ hours?/.test(message);
      throw new E2bApiError(400, 'create sandbox', lifetime ? 'lifetime-limit' : undefined);
    }
    const o = obj(await this.json('create sandbox', res));
    const sandboxID = str(o?.sandboxID);
    if (!o || !sandboxID) throw new E2bApiError(502, 'create sandbox');
    return {
      sandboxID,
      templateID: str(o.templateID) ?? '',
      envdAccessToken: str(o.envdAccessToken),
      domain: str(o.domain),
      envdVersion: str(o.envdVersion),
    };
  }

  async listSandboxes(metadata: Record<string, string>): Promise<E2bListed[]> {
    // E2B's filter: `metadata=` + URL-encoded `k1=v1&k2=v2`, each key and value URL-encoded.
    const q = Object.entries(metadata)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const res = await this.call('list sandboxes', `/sandboxes?metadata=${encodeURIComponent(q)}`, { method: 'GET' });
    const body = await this.json('list sandboxes', res);
    if (!Array.isArray(body)) throw new E2bApiError(502, 'list sandboxes');
    const out: E2bListed[] = [];
    for (const s of body) {
      const o = obj(s);
      const sandboxID = str(o?.sandboxID);
      const md = obj(o?.metadata);
      if (!o || !sandboxID || !md) continue;
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(md)) if (typeof v === 'string') clean[k] = v;
      out.push({ sandboxID, templateID: str(o.templateID) ?? '', metadata: clean });
    }
    return out;
  }

  async killSandbox(sandboxId: string): Promise<'killed' | 'not-found'> {
    const res = await this.call('kill sandbox', `/sandboxes/${encodeURIComponent(sandboxId)}`, {
      method: 'DELETE',
      okStatuses: [200, 204, 404],
    });
    await res.body?.cancel().catch(() => {});
    return res.status === 404 ? 'not-found' : 'killed';
  }

  private envdBase(conn: EnvdConn): string {
    if (this.o.envdUrl) return this.o.envdUrl(conn.sandboxId, conn.domain).replace(/\/+$/, '');
    if (!conn.domain) throw new E2bApiError(0, 'envd address');
    return `https://${ENVD_PORT}-${conn.sandboxId}.${conn.domain}`;
  }

  private envdHeaders(conn: EnvdConn, user: VmUser): Headers {
    const h = new Headers({
      authorization: `Basic ${Buffer.from(`${user}:`).toString('base64')}`,
      'e2b-sandbox-id': conn.sandboxId,
      'e2b-sandbox-port': String(ENVD_PORT),
    });
    if (conn.accessToken) h.set('x-access-token', conn.accessToken);
    return h;
  }

  async *startProcess(conn: EnvdConn, spec: ProcessSpec, signal: AbortSignal): AsyncIterable<ProcessEvent> {
    const headers = this.envdHeaders(conn, spec.user);
    headers.set('content-type', 'application/connect+json');
    headers.set('connect-protocol-version', '1');
    const body = connectEnvelope(0, {
      process: { cmd: spec.cmd, args: spec.args, envs: spec.envs, cwd: spec.cwd },
      stdin: false,
    });
    let res: Response;
    try {
      res = await this.fetchFn(`${this.envdBase(conn)}/process.Process/Start`, {
        method: 'POST',
        headers,
        body: new Uint8Array(body),
        signal,
        redirect: 'error',
      });
    } catch {
      throw new E2bApiError(0, 'start process');
    }
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => {});
      throw new E2bApiError(res.status || 502, 'start process');
    }
    let buf: Buffer = Buffer.alloc(0);
    const reader = res.body.getReader();
    try {
      for (;;) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch {
          throw new E2bApiError(0, 'process stream');
        }
        if (chunk.done) throw new E2bApiError(0, 'process stream');
        buf = Buffer.concat([buf, chunk.value]);
        let parsed: ReturnType<typeof readEnvelopes>;
        try {
          parsed = readEnvelopes(buf);
        } catch {
          throw new E2bApiError(502, 'process stream');
        }
        buf = parsed.rest;
        for (const m of parsed.messages) {
          if (m.flags & CONNECT_END_STREAM) {
            if (obj(m.body)?.error) throw new E2bApiError(502, 'process stream');
            return;
          }
          const ev = parseProcessEvent(m.body);
          if (ev) yield ev;
        }
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  async signalProcess(conn: EnvdConn, pid: number, sig: 'SIGKILL'): Promise<void> {
    const headers = this.envdHeaders(conn, 'asf');
    headers.set('content-type', 'application/json');
    headers.set('connect-protocol-version', '1');
    let res: Response;
    try {
      res = await this.fetchFn(`${this.envdBase(conn)}/process.Process/SendSignal`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ process: { pid }, signal: `SIGNAL_${sig}` }),
        signal: AbortSignal.timeout(this.timeoutMs),
        // Review m6: never follow a redirect (fetch keeps custom headers: the key, envd's token).
        redirect: 'error',
      });
    } catch {
      throw new E2bApiError(0, 'signal process');
    }
    await res.body?.cancel().catch(() => {});
    if (res.status !== 200) throw new E2bApiError(res.status, 'signal process');
  }

  async uploadFile(conn: EnvdConn, path: string, user: VmUser, data: Buffer): Promise<void> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)]), path.split('/').pop() ?? 'file');
    const q = new URLSearchParams({ path, username: user });
    let res: Response;
    try {
      res = await this.fetchFn(`${this.envdBase(conn)}/files?${q}`, {
        method: 'POST',
        headers: this.envdHeaders(conn, user),
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
        // Review m6: never follow a redirect (fetch keeps custom headers: the key, envd's token).
        redirect: 'error',
      });
    } catch {
      throw new E2bApiError(0, 'upload file');
    }
    await res.body?.cancel().catch(() => {});
    if (res.status !== 200) throw new E2bApiError(res.status, 'upload file');
  }

  async downloadFile(conn: EnvdConn, path: string, user: VmUser, maxBytes: number): Promise<Buffer> {
    const q = new URLSearchParams({ path, username: user });
    let res: Response;
    try {
      res = await this.fetchFn(`${this.envdBase(conn)}/files?${q}`, {
        method: 'GET',
        headers: this.envdHeaders(conn, user),
        signal: AbortSignal.timeout(this.timeoutMs),
        // Review m6: never follow a redirect (fetch keeps custom headers: the key, envd's token).
        redirect: 'error',
      });
    } catch {
      throw new E2bApiError(0, 'download file');
    }
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => {});
      throw new E2bApiError(res.status || 502, 'download file');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        size += r.value.length;
        if (size > maxBytes) throw new E2bApiError(413, 'download file');
        chunks.push(Buffer.from(r.value));
      }
    } catch (err) {
      if (err instanceof E2bApiError) throw err;
      throw new E2bApiError(0, 'download file');
    } finally {
      reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks);
  }
}
