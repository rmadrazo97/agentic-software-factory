// The Node binding over a real loopback socket.
import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { type HooksServer, listenHooks } from './http.js';
import { fixture, GH_SECRET, rig } from './testing/harness.js';
import { signGithub } from './verify.js';

const PR = fixture('github/pull_request.opened.json');
const ID = '72d3162e-cc78-11e3-81ab-4c9367dc0958';

interface Reply {
  status: number;
  body: string;
  connection: string | undefined;
}

function post(
  port: number,
  path: string,
  body: Buffer,
  headers: Record<string, string> = {},
  method = 'POST',
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        headers: {
          'content-type': 'application/json',
          'content-length': String(body.length),
          'x-github-event': 'pull_request',
          'x-github-delivery': ID,
          'x-hub-signature-256': signGithub(GH_SECRET, body),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString(),
            connection: res.headers.connection,
          }),
        );
      },
    );
    // A server that closes after answering may reset a large upload; the answer still counts.
    req.on('error', reject);
    req.end(body);
  });
}

let srv: HooksServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('listenHooks', () => {
  it('POST /v1/hooks/github with a signed fixture: 202, empty body, one wake-up', async () => {
    const r = await rig();
    srv = await listenHooks(r.intake, { port: 0 });
    const res = await post(srv.port, '/v1/hooks/github', PR);
    expect(res).toMatchObject({ status: 202, body: '' });
    expect(r.wakes).toHaveLength(1);
  });

  it('a query string is ignored; extra path segments and other prefixes are unknown sources', async () => {
    const r = await rig();
    srv = await listenHooks(r.intake, { port: 0 });
    expect((await post(srv.port, '/v1/hooks/github?x=1', PR)).status).toBe(202);
    expect((await post(srv.port, '/v1/hooks/github/extra', PR)).status).toBe(404);
    expect((await post(srv.port, '/v1/hooks/', PR)).status).toBe(404);
    expect((await post(srv.port, '/v1/hook/github', PR)).status).toBe(404);
    expect((await post(srv.port, '/v1/hooks/%67ithub', PR)).status).toBe(404);
  });

  it('refusals carry no body and close the connection', async () => {
    const r = await rig();
    srv = await listenHooks(r.intake, { port: 0 });
    const bad = await post(srv.port, '/v1/hooks/github', PR, { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` });
    expect(bad).toEqual({ status: 401, body: '', connection: 'close' });
    expect((await post(srv.port, '/v1/hooks/github', PR, {}, 'PUT')).status).toBe(405);
    expect(r.wakes).toEqual([]);
  });

  it('a body over the cap is answered 413 without being read', async () => {
    const r = await rig();
    srv = await listenHooks(r.intake, { port: 0 });
    const big = Buffer.alloc(2 * 1024 * 1024, 0x20);
    const res = await post(srv.port, '/v1/hooks/github', big).catch((e: NodeJS.ErrnoException) => e);
    // Either the 413 arrives, or the socket is reset while the client is still uploading.
    if ('status' in res) expect(res.status).toBe(413);
    else expect(['ECONNRESET', 'EPIPE']).toContain(res.code);
    expect(r.intake.counts().github?.rejected.too_large).toBe(1);
  });

  it('binds the configured host only', async () => {
    const r = await rig();
    srv = await listenHooks(r.intake, { port: 0 });
    expect(srv.server.address()).toMatchObject({ address: '127.0.0.1' });
  });
});
