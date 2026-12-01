// Node HTTP binding for the intake: `POST /v1/hooks/<source>`. Answers carry no body, so a sender
// learns a status code and nothing else. A body that was not read to the end (unknown source, over
// the cap, too slow) is not drained: the connection is closed after the answer.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HookIntake } from './intake.js';

export const HOOKS_PATH_PREFIX = '/v1/hooks/';

function sourceFromUrl(url: string | undefined): string {
  const path = (url ?? '').split('?', 1)[0] ?? '';
  if (!path.startsWith(HOOKS_PATH_PREFIX)) return '';
  const rest = path.slice(HOOKS_PATH_PREFIX.length);
  // No decoding: configured names are plain `[a-z0-9-]`, so an encoded name never matches one.
  return rest.includes('/') ? '' : rest;
}

/** A `(req, res)` listener; usable with `http.createServer` or a framework's raw request. */
export function hooksRequestListener(intake: HookIntake): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const finish = (status: number): void => {
      const keep = status >= 200 && status < 300 && req.complete;
      res.writeHead(status, { 'content-length': '0', ...(keep ? {} : { connection: 'close' }) });
      res.end(() => {
        if (!req.complete) req.destroy();
      });
    };
    intake
      .receive({ method: req.method ?? '', source: sourceFromUrl(req.url), headers: req.headers, body: req })
      .then((r) => finish(r.status))
      .catch(() => finish(500));
  };
}

export interface HooksServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

/**
 * Binds `intake.listen`. Only called when hooks are configured (`createHookIntake` returned an
 * intake). `port` overrides the configured one (tests pass 0 for a free port).
 */
export async function listenHooks(
  intake: HookIntake,
  opts: { port?: number; headersTimeoutMs?: number; requestTimeoutMs?: number } = {},
): Promise<HooksServer> {
  const server = createServer(
    { maxHeaderSize: 16 * 1024, headersTimeout: opts.headersTimeoutMs ?? 10_000 },
    hooksRequestListener(intake),
  );
  server.requestTimeout = opts.requestTimeoutMs ?? 30_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? intake.listen.port, intake.listen.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((e) => (e ? reject(e) : resolve()));
      }),
  };
}
