// The listener. Loopback only: the host is one of `127.0.0.1` or `::1` (the config schema allows
// nothing else, and this checks again). A TLS front or tunnel, if any, is the operator's; it must
// forward the configured origin's Host, or every request is refused (421).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AcceptScreenConfigError, type AcceptScreenOptions } from './config.js';
import { type AcceptScreen, createAcceptScreen } from './routes.js';

export interface RunningAcceptScreen {
  /** The bound address (the port is the real one when 0 was asked). */
  address: { host: string; port: number };
  screen: AcceptScreen;
  close(): Promise<void>;
}

export async function startAcceptScreen(o: AcceptScreenOptions): Promise<RunningAcceptScreen> {
  if (o.listen.host !== '127.0.0.1' && o.listen.host !== '::1') {
    throw new AcceptScreenConfigError('listen', 'the page listens on loopback only', ['accept.listen.host']);
  }
  const screen = createAcceptScreen(o);
  const server: Server = createServer(
    { requestTimeout: 15_000, headersTimeout: 10_000, maxHeaderSize: 8 * 1024 },
    (req, res) => screen.handle(req, res),
  );
  server.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: o.listen.host, port: o.listen.port, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const a = server.address() as AddressInfo;
  o.log('accept.page.started', { port: a.port });
  return {
    address: { host: a.address, port: a.port },
    screen,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
