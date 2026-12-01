// Test code only. A stand-in for one run's Envoy with its two listeners on two ports (plan
// §3.1): each answers any connection with its own name, so a probe can tell which it reached.
import { createServer, type Server } from 'node:net';

export interface TwoListeners {
  sandbox: { host: string; port: number };
  seat: { host: string; port: number };
  close(): Promise<void>;
}

export const SANDBOX_LISTENER_HELLO = 'asf-sandbox-listener';
export const SEAT_LISTENER_HELLO = 'asf-seat-listener';

async function listen(hello: string): Promise<{ server: Server; port: number }> {
  const server = createServer((c) => {
    c.on('error', () => {});
    c.end(`${hello}\n`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('no port');
  return { server, port: addr.port };
}

export async function startTwoListeners(): Promise<TwoListeners> {
  const sb = await listen(SANDBOX_LISTENER_HELLO);
  const seat = await listen(SEAT_LISTENER_HELLO);
  return {
    sandbox: { host: '127.0.0.1', port: sb.port },
    seat: { host: '127.0.0.1', port: seat.port },
    close: async () => {
      await Promise.all([sb.server, seat.server].map((s) => new Promise<void>((r) => s.close(() => r()))));
    },
  };
}

/**
 * A node one-liner for `sh`: connects to `host:port`, prints what it reads, or `ERR <code>`.
 * Argv: [node, -e, PROBE_SOURCE, host, port].
 */
export const PROBE_SOURCE = `const net = require('node:net');
const [host, port] = process.argv.slice(1);
const c = net.connect({ host, port: Number(port) });
let out = '';
const t = setTimeout(() => { console.log('ERR TIMEOUT'); process.exit(0); }, 3000);
c.on('data', (d) => { out += d; });
c.on('end', () => { clearTimeout(t); console.log(out.trim() || 'EMPTY'); process.exit(0); });
c.on('error', (e) => { clearTimeout(t); console.log('ERR ' + (e.code || 'UNKNOWN')); process.exit(0); });`;
