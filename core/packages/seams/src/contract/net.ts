// Small socket helpers for the v0.6 egress and proxy suites: a CONNECT request, a raw HTTP/1.1
// request over a connection the caller made, and the two upstreams the suites own. Test code only.
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

export interface HostPort {
  host: string;
  port: number;
}

/** `http://host:port` → host and port (the port is explicit in every `ProxySpec.url`). */
export function hostPortOf(url: string): HostPort {
  const u = new URL(url);
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) };
}

/** Status of a response head's first line, or 0 when there is none. */
function statusOf(head: string): number {
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(head);
  return m ? Number(m[1]) : 0;
}

/**
 * Sends `CONNECT <authority>` to the proxy. Resolves with the status and the socket positioned
 * after the response head (the tunnel, when the status is 200). A closed or reset connection is
 * status 0. The caller ends the socket.
 */
export function proxyConnect(
  proxy: HostPort,
  authority: string,
  timeoutMs = 10_000,
): Promise<{ status: number; socket: net.Socket }> {
  return new Promise((resolve) => {
    const s = net.connect(proxy);
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (status: number, rest?: Buffer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.off('data', onData);
      // Paused, so nothing after the head is lost before the caller reads (`exchange` resumes).
      s.pause();
      if (rest && rest.length > 0) s.unshift(rest);
      resolve({ status, socket: s });
    };
    const timer = setTimeout(() => finish(0), timeoutMs);
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      finish(statusOf(buf.subarray(0, end).toString('latin1')), buf.subarray(end + 4));
    };
    s.on('data', onData);
    s.on('error', () => finish(0));
    s.on('close', () => finish(0));
    s.on('connect', () => s.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
  });
}

/** Writes `data` into a tunnel and resolves with what came back within `ms` (an echo upstream). */
export function exchange(socket: Duplex, data: string, ms = 2_000): Promise<string> {
  return new Promise((resolve) => {
    let got = '';
    const t = setTimeout(() => resolve(got), ms);
    socket.on('data', (d: Buffer) => {
      got += d.toString();
      if (got.length >= data.length) {
        clearTimeout(t);
        resolve(got);
      }
    });
    socket.on('error', () => {
      clearTimeout(t);
      resolve(got);
    });
    socket.resume();
    socket.write(data);
  });
}

export interface RawResponse {
  status: number;
  body: string;
}

/**
 * One HTTP/1.1 request over `socket` (`Connection: close`), read to the end. `target` is the
 * request target: a path, or an absolute URL for an absolute-form request to a proxy.
 */
export function rawRequest(
  socket: Duplex,
  i: { method: string; target: string; host: string; headers?: Record<string, string>; body?: string },
  timeoutMs = 10_000,
): Promise<RawResponse> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const text = buf.toString('utf8');
      const end = text.indexOf('\r\n\r\n');
      resolve({ status: statusOf(text), body: end < 0 ? '' : text.slice(end + 4) });
      socket.destroy();
    };
    const timer = setTimeout(finish, timeoutMs);
    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
    });
    socket.on('end', finish);
    socket.on('close', finish);
    socket.on('error', finish);
    socket.resume();
    const body = i.body ?? '';
    const lines = [`${i.method} ${i.target} HTTP/1.1`, `Host: ${i.host}`, 'Connection: close'];
    for (const [k, v] of Object.entries(i.headers ?? {})) lines.push(`${k}: ${v}`);
    if (body.length > 0 || !['GET', 'HEAD'].includes(i.method))
      lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n${body}`);
  });
}

/** v0.7: the model path the HTTP upstream answers as a Messages API (`proxyContract`'s model group). */
export const CONTRACT_MESSAGES_PATH = '/v1/messages';
/** The usage every contract Messages answer reports. */
export const CONTRACT_USAGE = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } as const;

function contractMessagesAnswer(requestBody: string): string {
  let model = 'unknown';
  try {
    const b: unknown = JSON.parse(requestBody);
    if (typeof b === 'object' && b !== null && typeof (b as { model?: unknown }).model === 'string') {
      model = (b as { model: string }).model;
    }
  } catch {}
  return JSON.stringify({
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: 'ok' }],
    usage: {
      input_tokens: CONTRACT_USAGE.input,
      output_tokens: CONTRACT_USAGE.output,
      cache_read_input_tokens: CONTRACT_USAGE.cacheRead,
      cache_creation_input_tokens: CONTRACT_USAGE.cacheWrite,
    },
  });
}

/** A request an upstream received. */
export interface SeenRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** The two far ends the proxy suites own: a TCP echo server and a recording HTTP server. */
export interface ContractUpstreams {
  /** Replies `echo:<data>` to whatever it gets (a tunnel's far end). */
  echo: HostPort;
  /**
   * Records every request in `seen` and answers `200 ok <method> <url>` (a read host's far end);
   * v0.7: a `POST` to `CONTRACT_MESSAGES_PATH` gets a Messages JSON answer naming the asked model.
   */
  http: HostPort & { seen: SeenRequest[] };
  close(): Promise<void>;
}

export async function startUpstreams(): Promise<ContractUpstreams> {
  const echo = net.createServer((s) => {
    s.on('data', (d) => s.write(`echo:${d.toString()}`));
    s.on('error', () => {});
  });
  const seen: SeenRequest[] = [];
  const web = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => {
      body += d.toString();
    });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      // v0.7: the model host's far end answers a Messages call with the asked model and usage.
      if (req.method === 'POST' && (req.url ?? '').split('?')[0] === CONTRACT_MESSAGES_PATH) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(contractMessagesAnswer(body));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`ok ${req.method} ${req.url}`);
    });
  });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  return {
    echo: { host: '127.0.0.1', port: (echo.address() as AddressInfo).port },
    http: { host: '127.0.0.1', port: (web.address() as AddressInfo).port, seen },
    close: async () => {
      await new Promise<void>((r) => echo.close(() => r()));
      web.closeAllConnections();
      await new Promise<void>((r) => web.close(() => r()));
    },
  };
}
