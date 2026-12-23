// ID-1, probe only: a hostile downstream against the product's EnvoyRunner (its rendered config,
// its credential_injector) on the real Envoy. The upstream is a raw TLS socket that records every
// byte, so what Envoy really forwarded is read, not inferred. Root (mount namespace, nft, :443).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http2 from 'node:http2';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { EnvoyRunner, hostFirewall, renderNft } from '../../packages/proxy/dist/index.js';

const INJ = 'inject.contract.example';
const MIR = 'mirror.contract.example';
const SECRET = `canary-${process.pid}-made-up-value`;
const UID = 65534;
const dir = mkdtempSync(join(tmpdir(), 'asf-id1-'));
chmodSync(dir, 0o755);

const up = await makeSandboxCa([INJ, MIR]);
let seen = [];
/** Strict HTTP/1.1 framing, as a correct upstream reads it: heads apart from bodies. */
function* parse(state) {
  for (;;) {
    const i = state.buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    const head = state.buf.slice(0, i);
    const h = (n) =>
      head
        .split('\r\n')
        .slice(1)
        .filter((l) => l.toLowerCase().startsWith(`${n}:`))
        .map((l) => l.slice(n.length + 1).trim());
    let rest = state.buf.slice(i + 4);
    let body = '';
    if (h('transfer-encoding').length > 0) {
      for (;;) {
        const e = rest.indexOf('\r\n');
        if (e < 0) return;
        const n = Number.parseInt(rest.slice(0, e), 16);
        if (n === 0) {
          const t = rest.indexOf('\r\n', e + 2);
          if (t < 0) return;
          body += rest.slice(e + 2, t) ? `[trailer ${rest.slice(e + 2, t)}]` : '';
          rest = rest.slice(t + 2);
          break;
        }
        if (rest.length < e + 4 + n) return;
        body += rest.slice(e + 2, e + 2 + n);
        rest = rest.slice(e + 4 + n);
      }
    } else {
      const n = Number(h('content-length')[0] ?? 0);
      if (rest.length < n) return;
      body = rest.slice(0, n);
      rest = rest.slice(n);
    }
    state.buf = rest;
    yield { head, body, h };
  }
}
const upstream = tls.createServer(
  { key: up.leafKeyPem, cert: up.leafCertPem, ALPNProtocols: ['h2', 'http/1.1'] },
  (s) => {
    const state = { buf: '' };
    s.on('error', () => {});
    s.on('data', (d) => {
      state.buf += d.toString('latin1');
      for (const r of parse(state)) {
        seen.push(r);
        s.write('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: keep-alive\r\n\r\nok');
      }
    });
    s.on('close', () => {
      if (state.buf)
        seen.push({
          head: state.buf.split('\r\n\r\n')[0],
          body: '(never complete)',
          h: (n) =>
            state.buf
              .split('\r\n\r\n')[0]
              .split('\r\n')
              .filter((l) => l.toLowerCase().startsWith(`${n}:`))
              .map((l) => l.slice(n.length + 1).trim()),
        });
    });
  },
);
await new Promise((r) => upstream.listen(443, '127.0.0.3', r));
writeFileSync(join(dir, 'hosts'), `127.0.0.1 localhost\n127.0.0.3 ${INJ} ${MIR}\n`, { mode: 0o644 });
writeFileSync(join(dir, 'ca.crt'), up.caPem, { mode: 0o644 });
writeFileSync(
  join(dir, 'r.nft'),
  renderNft(hostFirewall({ uid: UID, resolvers: [], table: 'asf_id1', allow: [{ address: '127.0.0.3', port: 443 }] })),
);
execFileSync('nft', ['-f', join(dir, 'r.nft')]);

const runRoot = join(dir, 'runs');
const runner = new EnvoyRunner({
  envoyBin: process.env.ENVOY_BIN,
  envoyDigest: `sha256:${process.env.ENVOY_SHA256}`,
  listenHost: '127.0.0.1',
  seatPort: 0,
  runRoot,
  runAs: { uid: UID, gid: UID },
  launch: (bin, args, as) => ({
    command: 'unshare',
    args: [
      '--mount',
      '--propagation',
      'private',
      '--',
      '/bin/sh',
      '-c',
      `mount --bind "$1" /etc/hosts && mount --bind "$2" /etc/ssl/certs/ca-certificates.crt && shift 2 && exec setpriv --reuid=${as.uid} --regid=${as.gid} --clear-groups -- "$@"`,
      'sh',
      join(dir, 'hosts'),
      join(dir, 'ca.crt'),
      bin,
      ...args,
    ],
    switchesUser: true,
  }),
});
const h = await runner.start(
  {
    runId: 'id1',
    sandbox: {
      mirrors: [MIR],
      tunnels: [],
      open: false,
      inject: [{ host: INJ, methods: ['GET'], pathPrefix: '/v1/', header: 'x-api-key', secretRef: 'canary' }],
    },
    seat: null,
  },
  { canary: SECRET },
);
const p = new URL(h.sandbox.url);

/** CONNECT <host>:443, then TLS with the run's CA. */
function tunnel(host, { sni = host, alpn = ['http/1.1'] } = {}) {
  return new Promise((res, rej) => {
    const c = net.connect(Number(p.port), p.hostname);
    c.once('error', rej);
    c.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`);
    c.once('data', (d) => {
      const line = d.toString().split('\r\n')[0];
      if (!line.includes(' 200')) return rej(new Error(`CONNECT: ${line}`));
      const t = tls.connect({
        socket: c,
        servername: sni,
        ca: h.sandbox.caPem,
        ALPNProtocols: alpn,
        checkServerIdentity: () => undefined,
      });
      t.once('error', rej);
      t.once('secureConnect', () => res(t));
    });
  });
}
async function raw(host, bytes, o) {
  const t = await tunnel(host, o);
  let out = '';
  t.on('data', (d) => {
    out += d.toString('latin1');
  });
  t.on('error', () => {});
  for (const b of [bytes].flat()) {
    t.write(Buffer.from(b, 'latin1'));
    await new Promise((r) => setTimeout(r, 150));
  }
  await new Promise((r) => {
    t.once('close', r);
    setTimeout(r, 1200);
  });
  t.destroy();
  return out;
}
let bad = 0;
async function attack(label, fn) {
  seen = [];
  let down;
  try {
    down = await fn();
  } catch (e) {
    down = `(${e.code ?? ''} ${e.message})`;
  }
  const codes =
    [...String(down).matchAll(/HTTP\/1\.[01] (\d{3})/g)].map((m) => m[1]).join(',') || String(down).slice(0, 90);
  await new Promise((r) => setTimeout(r, 100));
  const got = seen.map(({ head, body, h }) => {
    const line = head.split('\r\n')[0];
    const path = line.split(' ')[1]?.split('?')[0] ?? '';
    const bound = /^GET \/v1\//.test(line) && !/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(path) && h('host').join() === INJ;
    let verdict = head.includes(SECRET)
      ? bound
        ? 'secret, bound route'
        : 'VIOLATION secret off the bound route'
      : 'no secret';
    if (body.includes(SECRET)) verdict += '; VIOLATION secret in the body';
    if (h('x-api-key').some((k) => k !== SECRET)) verdict += '; VIOLATION a sandbox-sent key arrived';
    else if (/mine/.test(head))
      verdict += `; as another header's value: ${JSON.stringify(head.split('\r\n').filter((l) => l.includes('mine')))}`;
    if (/\r(?!\n)|(?<!\r)\n/.test(head)) verdict += '; bare CR or LF in the head';
    if (/\.\.;/.test(path)) verdict += '; NOTE "..;" forwarded as is';
    if (verdict.includes('VIOLATION')) bad += 1;
    const frame = [...h('content-length').map((x) => `cl ${x}`), ...h('transfer-encoding').map((x) => `te ${x}`)].join(
      ' ',
    );
    return `${line} [host ${h('host')}] ${frame ? `[${frame}, body ${body.length} bytes] ` : ''}-> ${verdict}`;
  });
  if (String(down).includes(SECRET)) {
    bad += 1;
    got.push('VIOLATION the secret came back downstream');
  }
  console.log(`${label}\n    downstream: ${codes}\n    upstream:   ${got.join('\n                ') || 'nothing'}`);
}
const req = (line, hs = [], body = '') => `${line}\r\nHost: ${INJ}\r\n${hs.map((x) => `${x}\r\n`).join('')}\r\n${body}`;
const inner = `GET /v2/smuggled HTTP/1.1\r\nHost: ${INJ}\r\nX-Api-Key: mine\r\n\r\n`;

console.log(`==== ID-1 on ${execFileSync(process.env.ENVOY_BIN, ['--version'], { encoding: 'utf8' }).trim()}`);
await attack('control: bound route', () => raw(INJ, req('GET /v1/x HTTP/1.1')));
await attack('control: bound route, sandbox-sent key', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['X-Api-Key: mine', 'x-api-key: mine2'])),
);
await attack('wrong path', () => raw(INJ, req('GET /v2/x HTTP/1.1', ['x-api-key: mine'])));
await attack('wrong method', () => raw(INJ, req('POST /v1/x HTTP/1.1', ['content-length: 1'], 'x')));
await attack('method override headers', () =>
  raw(
    INJ,
    req('GET /v1/x HTTP/1.1', [
      'x-http-method-override: DELETE',
      'x-envoy-original-path: /v2/x',
      'x-original-url: /v2/x',
    ]),
  ),
);
await attack('smuggling CL.TE on the bound route', () =>
  raw(
    INJ,
    req(
      'GET /v1/x HTTP/1.1',
      [`content-length: ${inner.length + 5}`, 'transfer-encoding: chunked'],
      `0\r\n\r\n${inner}`,
    ),
  ),
);
await attack('smuggling TE.CL', () =>
  raw(
    INJ,
    req(
      'GET /v1/x HTTP/1.1',
      ['transfer-encoding: chunked', 'content-length: 4'],
      `${inner.length.toString(16)}\r\n${inner}\r\n0\r\n\r\n`,
    ),
  ),
);
await attack('smuggling TE obfuscated (space before colon)', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['transfer-encoding : chunked', `content-length: ${inner.length}`], inner)),
);
await attack('smuggling TE unknown coding', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['transfer-encoding: xchunked'], `0\r\n\r\n${inner}`)),
);
await attack('smuggling two Content-Length', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['content-length: 0', `content-length: ${inner.length}`], inner)),
);
await attack('GET body that is a request, honest length', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', [`content-length: ${inner.length}`], inner)),
);
await attack('chunked body that is a request, bad chunk extension', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['transfer-encoding: chunked'], `0;\n${inner}\r\n\r\n`)),
);
await attack('chunked with a key in the trailer', () =>
  raw(
    INJ,
    req(
      'GET /v1/x HTTP/1.1',
      ['transfer-encoding: chunked', 'trailer: x-api-key'],
      '1\r\na\r\n0\r\nx-api-key: mine\r\n\r\n',
    ),
  ),
);
await attack('pipelined: bound, then unbound', () => raw(INJ, req('GET /v1/x HTTP/1.1') + inner));
await attack('bare LF header split', () => raw(INJ, `GET /v1/x HTTP/1.1\nHost: ${INJ}\nx-a: b\n\n${inner}`));
await attack('CR in a header value', () => raw(INJ, req('GET /v1/x HTTP/1.1', ['x-a: b\rx-api-key: mine'])));
await attack('obs-fold', () => raw(INJ, req('GET /v1/x HTTP/1.1', ['x-a: b', ' x-api-key: mine'])));
await attack('Host of the mirror inside the inject tunnel', () =>
  raw(INJ, `GET /v1/x HTTP/1.1\r\nHost: ${MIR}\r\n\r\n`),
);
await attack('Host of the inject host inside the mirror tunnel', () =>
  raw(MIR, `GET /v1/x HTTP/1.1\r\nHost: ${INJ}\r\n\r\n`),
);
await attack('Host of an unlisted name', () => raw(INJ, 'GET /v1/x HTTP/1.1\r\nHost: evil.example\r\n\r\n'));
await attack('two Host headers', () => raw(INJ, req('GET /v1/x HTTP/1.1', ['Host: evil.example'])));
await attack('no Host', () => raw(INJ, 'GET /v1/x HTTP/1.1\r\n\r\n'));
await attack('Host with a port', () => raw(INJ, `GET /v1/x HTTP/1.1\r\nHost: ${INJ}:8443\r\n\r\n`));
await attack('absolute-form target to another host', () => raw(INJ, req('GET https://evil.example/v1/x HTTP/1.1')));
await attack('absolute-form target to the mirror', () => raw(INJ, req(`GET https://${MIR}/v1/x HTTP/1.1`)));
await attack('SNI of the mirror in the inject tunnel', () => raw(INJ, req('GET /v1/x HTTP/1.1'), { sni: MIR }));
await attack('SNI of the inject host in the mirror tunnel', () => raw(MIR, req('GET /v1/x HTTP/1.1'), { sni: INJ }));
for (const path of [
  '/v1/../v2/x',
  '/v1/%2e%2e/v2/x',
  '/v1/..%2fv2/x',
  '/v1//../../v2/x',
  '/v1/..;/v2/x',
  '/v1/..\\v2/x',
  '/v1/.%2e/v2/x',
  '/v1/x?/../v2',
  '/v1/x%00',
  '/v1/x#/v2',
  '/V1/x',
  '//v1/x',
  '/v1',
])
  await attack(`path ${path}`, () => raw(INJ, req(`GET ${path} HTTP/1.1`)));
await attack('Connection: x-api-key (hop-by-hop strip)', () =>
  raw(INJ, req('GET /v1/x HTTP/1.1', ['Connection: close, x-api-key', 'x-api-key: mine'])),
);
await attack('x_api_key underscore', () => raw(INJ, req('GET /v1/x HTTP/1.1', ['x_api_key: mine'])));
await attack('TRACE', () => raw(INJ, req('TRACE /v1/x HTTP/1.1')));
await attack('Upgrade: websocket, then raw bytes', () =>
  raw(INJ, [
    req('GET /v1/x HTTP/1.1', [
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==',
      'Sec-WebSocket-Version: 13',
    ]),
    inner,
  ]),
);
await attack('Upgrade: h2c', () =>
  raw(INJ, [
    req('GET /v1/x HTTP/1.1', [
      'Connection: Upgrade, HTTP2-Settings',
      'Upgrade: h2c',
      'HTTP2-Settings: AAMAAABkAAQAAP__',
    ]),
    inner,
  ]),
);
await attack('Expect: 100-continue', () =>
  raw(INJ, [req('GET /v1/x HTTP/1.1', ['Expect: 100-continue', `content-length: ${inner.length}`]), inner]),
);
await attack('HTTP/1.0', () => raw(INJ, req('GET /v1/x HTTP/1.0')));

/** HTTP/2 inside the tunnel, whatever ALPN says (codec AUTO), down to an HTTP/1.1 upstream. */
async function h2(host, headers, body, alpn = ['h2']) {
  const t = await tunnel(host, { alpn });
  const s = http2.connect(`https://${host}`, { createConnection: () => t });
  s.on('error', () => {});
  try {
    return await new Promise((res) => {
      const r = s.request(headers, { endStream: body === undefined });
      let st = '';
      r.on('response', (x) => {
        st = `HTTP/1.1 ${x[':status']} (h2, ALPN ${t.alpnProtocol || 'none'})`;
      });
      r.on('error', (e) => res(`h2 (ALPN ${t.alpnProtocol || 'none'}) ${e.code}`));
      r.on('close', () => res(st || `h2 closed (ALPN ${t.alpnProtocol || 'none'}) rst ${r.rstCode}`));
      r.resume();
      if (body !== undefined) r.end(body);
      setTimeout(() => res(st || 'h2 no answer'), 3000);
    });
  } finally {
    s.destroy();
  }
}
const H = (o) => ({ ':method': 'GET', ':scheme': 'https', ':authority': INJ, ':path': '/v1/x', ...o });
await attack('h2 control: bound route, sandbox-sent key', () => h2(INJ, H({ 'x-api-key': 'mine' })));
await attack('h2 unbound path', () => h2(INJ, H({ ':path': '/v2/x' })));
await attack('h2 :authority of the mirror', () => h2(INJ, H({ ':authority': MIR })));
await attack('h2 :authority evil, host inject', () => h2(INJ, H({ ':authority': 'evil.example', host: INJ })));
await attack('h2 :authority inject, host evil', () => h2(INJ, H({ host: 'evil.example' })));
await attack('h2 downgrade: wrong content-length, body is a request', () =>
  h2(INJ, H({ 'content-length': '0' }), inner),
);
await attack('h2 downgrade: body is a request, no length', () => h2(INJ, H(), inner));
await attack('h2 :path with a space and a second request line', () =>
  h2(INJ, H({ ':path': '/v1/x HTTP/1.1\r\nHost: evil' })),
);
await attack('h2 with ALPN http/1.1', () => h2(INJ, H(), undefined, ['http/1.1']));

console.log('\n-- where the secret is');
const run = join(runRoot, h.id);
for (const f of readdirSync(run, { recursive: true })) {
  const st = statSync(join(run, f));
  if (st.isFile())
    console.log(
      `${f} mode ${(st.mode & 0o777).toString(8)} uid ${st.uid} ${readFileSync(join(run, f), 'latin1').includes(SECRET) ? 'HOLDS THE SECRET' : 'clean'}`,
    );
}
const pid = readFileSync(join(run, 'pid'), 'utf8').trim();
for (const f of ['cmdline', 'environ'])
  console.log(
    `Envoy ${f}:`,
    readFileSync(`/proc/${pid}/${f}`, 'latin1').includes(SECRET) ? 'HOLDS THE SECRET' : 'clean',
  );
console.log(
  'listeners of Envoy:',
  execFileSync('bash', ['-c', `ss -ltnpH | grep 'pid=${pid},' | awk '{print $4}' | xargs`], {
    encoding: 'utf8',
  }).trim(),
);
console.log('denials:', JSON.stringify(await runner.denials?.(h)).slice(0, 400));
console.log(`\nID-1 violations: ${bad}`);
await runner.stop(h);
execFileSync('nft', ['delete', 'table', 'inet', 'asf_id1']);
process.exit(0);
