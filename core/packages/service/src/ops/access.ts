// Operator access (plan-v0.8 3.1, inv-84; request ahead-v08-ops 5): the `pam_exec` session hook
// (`deploy/hook/asf-session-hook`) posts one fixed-field line per host session open and close to
// this Unix socket; the service writes one `operator.access` row per connection. Every connection
// is a row: a line that does not parse, is too long, arrives empty or is off the clock becomes
// `unreadable` at the receive time (`toAccessEvent`), never dropped. The row holds the account
// class, the PAM service and the session PID, never a login name. The socket folder is mounted into
// the service only (compose.yaml); the socket itself is 0600 (the hook runs as root under PAM).
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import type { Store } from '@asf/api';
import { HOOK_LINE_MAX_BYTES, toAccessEvent } from '@asf/operator-access';
import type { ServiceLogger } from '../context.js';

/** The socket in the service container (host `/run/asf-access/access.sock`, compose.yaml). */
export const ACCESS_SOCKET_PATH = '/run/asf/access/access.sock';
/** The hook gives up after 2 s; a connection idle this long is closed and recorded as it stands. */
export const ACCESS_READ_TIMEOUT_MS = 3_000;
/** At most this many open connections; more wait in the kernel's backlog. */
export const ACCESS_MAX_CONNECTIONS = 32;

export interface AccessListenerDeps {
  store: Pick<Store, 'appendLog'>;
  now: () => Date;
  log: ServiceLogger;
  /** Default `ACCESS_SOCKET_PATH`. */
  path?: string;
}

export interface AccessListener {
  listen(): Promise<void>;
  close(): Promise<void>;
  /** Resolves when every row of the connections seen so far is written (tests). */
  settled(): Promise<void>;
}

export function createAccessListener(d: AccessListenerDeps): AccessListener {
  const path = d.path ?? ACCESS_SOCKET_PATH;
  const pending = new Set<Promise<void>>();
  let server: Server | null = null;

  function record(bytes: Buffer): void {
    const data = toAccessEvent(bytes, d.now());
    const p = d.store
      .appendLog({
        event: 'operator.access',
        data,
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
      })
      .then(
        () => undefined,
        () => d.log.error('ops.access_unrecorded', { kind: data.kind }),
      );
    pending.add(p);
    void p.finally(() => pending.delete(p));
  }

  function onConnection(sock: Socket): void {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sock.destroy();
      // More than one line's worth is cut at the limit + 1, so the parser refuses it as too long.
      record(Buffer.concat(chunks).subarray(0, HOOK_LINE_MAX_BYTES + 1));
    };
    sock.setTimeout(ACCESS_READ_TIMEOUT_MS, finish);
    sock.on('data', (b: Buffer) => {
      chunks.push(b);
      size += b.length;
      if (size > HOOK_LINE_MAX_BYTES) finish();
    });
    sock.on('end', finish);
    sock.on('error', finish);
    sock.on('close', finish);
  }

  return {
    async listen() {
      // A socket left by an earlier process is removed; anything else at the path is refused.
      const st = await lstat(path).catch(() => null);
      if (st) {
        if (!st.isSocket()) throw new Error('ops.access: the socket path holds something else');
        await unlink(path);
      }
      const s = createServer({ allowHalfOpen: false }, onConnection);
      s.maxConnections = ACCESS_MAX_CONNECTIONS;
      await new Promise<void>((resolve, reject) => {
        s.once('error', reject);
        s.listen(path, () => {
          s.off('error', reject);
          resolve();
        });
      });
      s.on('error', () => d.log.error('ops.access_socket_error'));
      await chmod(path, 0o600);
      server = s;
      d.log.info('ops.access_listening');
    },
    async close() {
      const s = server;
      server = null;
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
      await this.settled();
    },
    async settled() {
      while (pending.size > 0) await Promise.all([...pending]);
    },
  };
}
