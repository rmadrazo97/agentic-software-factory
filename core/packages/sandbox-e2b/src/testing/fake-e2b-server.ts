// An in-process HTTP fake of the E2B API (plan-v0.6 V6-3), from E2B's public API reference:
//   control plane  GET /templates, POST /sandboxes, GET /sandboxes?metadata=, DELETE /sandboxes/{id}
//   envd           POST /process.Process/Start (Connect server stream, JSON codec),
//                  POST /process.Process/SendSignal, GET|POST /files?path=&username=
// One server answers both; envd requests are routed by the `E2b-Sandbox-Id` header (as E2B's
// client proxy does). Every request is recorded for assertions (inv-49, "no credential in the VM").
//
// Each sandbox is a fake VM (./namespaces.ts): its own PID, mount and network namespaces, so
// commands really run, `kill -9 -1` stays inside, and the network is really closed. The proxy's
// one allowed destination is served by a forwarder into the VM's network namespace, only after
// the template's lockdown is called with an address that the create request allowed.
// Root in the VM is emulated for exactly one command: the template's lockdown script.
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, createServer as createNetServer, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { connectEnvelope, readEnvelopes } from '../http-client.js';
import { LOCKDOWN_BIN, RUN_HOME } from '../vm.js';
import { loopbackUp, type NsVm, namespacesAvailable, nsenterArgs, startNsVm, stopNsVm } from './namespaces.js';

export { namespacesAvailable } from './namespaces.js';

export type FakeOp = 'templates' | 'create' | 'list' | 'delete' | 'start' | 'signal' | 'upload' | 'download';
export type Fault =
  | { status: number }
  /** No answer at all (the client's timeout must fire). */
  | 'hang'
  /** create only: the sandbox is made, then no answer (an orphan the adapter must clean up). */
  | 'hang-after-create'
  /** upload only: the connection is cut before an answer. */
  | 'cut-upload'
  /** upload only: half the bytes are stored, then 200 (a half-uploaded tar). */
  | 'truncate-upload'
  /** start only: the sandbox vanishes 300 ms after the process starts (a VM gone mid-exec). */
  | 'vanish-after-start';

export interface RecordedRequest {
  api: 'control' | 'envd';
  op: FakeOp | 'unknown';
  method: string;
  path: string;
  query: Record<string, string>;
  sandboxId?: string;
  user?: string;
  /** Parsed JSON body (create request, process start, signal). */
  json?: unknown;
  /** Upload content. */
  bytes?: Buffer;
}

export interface FakeE2bOptions {
  /** Required as `X-API-Key` on the control plane when set. */
  apiKey?: string;
  templates?: { templateID: string; buildID: string; aliases?: string[] }[];
  /** A provider that ignores the network settings: no network namespace (for the probe's refusal). */
  leaveNetworkOpen?: boolean;
}

interface FakeVm {
  id: string;
  token: string;
  templateID: string;
  metadata: Record<string, string>;
  allowOut: string[];
  dir: string;
  ns: NsVm;
  loUp: boolean;
  procs: Map<number, ChildProcess>;
  streams: Set<ServerResponse>;
  forward: { proc: ChildProcess; server: NetServer } | null;
}

const ENVD_DEFAULT_ENV = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', USER: 'asf' };

/** Forwarder run inside the VM's network namespace: listens on the allowed address, relays to a unix socket. */
const FORWARDER = [
  "const net = require('node:net');",
  'const [ip, port, sock] = process.argv.slice(1);',
  'net.createServer((c) => { const u = net.connect(sock); c.pipe(u).pipe(c);',
  "  c.on('error', () => u.destroy()); u.on('error', () => c.destroy()); })",
  "  .listen(Number(port), ip, () => process.stdout.write('ready\\n'));",
].join('\n');

export class FakeE2bServer {
  readonly requests: RecordedRequest[] = [];
  /** What the lockdown emulation received, per sandbox. */
  readonly lockdowns = new Map<string, { ip: string; port: number; caPem: string; forwarding: boolean }>();
  private readonly vms = new Map<string, FakeVm>();
  private readonly issuedTokens = new Set<string>();
  private readonly faults = new Map<FakeOp, Fault[]>();
  private readonly templates: { templateID: string; buildID: string; aliases: string[] }[];
  private server: Server | null = null;
  private root = '';
  url = '';

  constructor(private readonly o: FakeE2bOptions = {}) {
    this.templates = (o.templates ?? []).map((t) => ({ ...t, aliases: t.aliases ?? [] }));
  }

  async start(): Promise<this> {
    const ns = await namespacesAvailable();
    if (!ns.ok) throw new Error(`fake e2b: ${ns.reason}`);
    this.root = await realpath(await mkdtemp(join(tmpdir(), 'asf-fake-e2b-')));
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      });
    });
    await new Promise<void>((r) => this.server?.listen(0, '127.0.0.1', r));
    const a = this.server.address();
    this.url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
    return this;
  }

  async close(): Promise<void> {
    for (const id of [...this.vms.keys()]) await this.removeVm(id);
    this.server?.closeAllConnections();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    if (this.root) await rm(this.root, { recursive: true, force: true });
  }

  /** The next request of `op` meets `fault` (queued, one per request). */
  failNext(op: FakeOp, fault: Fault): void {
    const q = this.faults.get(op) ?? [];
    q.push(fault);
    this.faults.set(op, q);
  }

  /** Every envd access token this fake issued (for "no credential in the VM" checks). */
  accessTokens(): string[] {
    return [...this.issuedTokens];
  }

  /** IDs of live sandboxes. */
  liveIds(): string[] {
    return [...this.vms.keys()];
  }

  /** The VM's /home on this machine (`<it>/asf/step` is the step folder). */
  homeOf(id: string): string {
    return join(this.root, id, 'home');
  }

  /** The VM disappears without an API call (host crash, eviction). */
  async vanish(id: string): Promise<void> {
    const vm = this.vms.get(id);
    if (!vm) return;
    for (const s of vm.streams) s.destroy();
    await this.removeVm(id);
  }

  private takeFault(op: FakeOp): Fault | null {
    const q = this.faults.get(op);
    const f = q?.shift() ?? null;
    if (q && q.length === 0) this.faults.delete(op);
    return f;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const u = new URL(req.url ?? '/', 'http://fake');
    const query = Object.fromEntries(u.searchParams.entries());
    const sandboxHeader = req.headers['e2b-sandbox-id'];
    const body = await readBody(req);
    if (typeof sandboxHeader === 'string') {
      await this.envd(req, res, u.pathname, query, sandboxHeader, body);
      return;
    }
    await this.control(req, res, u.pathname, query, body);
  }

  // ---- control plane ----

  private async control(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    query: Record<string, string>,
    body: Buffer,
  ): Promise<void> {
    const method = req.method ?? 'GET';
    const op: FakeOp | 'unknown' =
      method === 'GET' && path === '/templates'
        ? 'templates'
        : method === 'POST' && path === '/sandboxes'
          ? 'create'
          : method === 'GET' && path === '/sandboxes'
            ? 'list'
            : method === 'DELETE' && path.startsWith('/sandboxes/')
              ? 'delete'
              : 'unknown';
    const rec: RecordedRequest = { api: 'control', op, method, path, query };
    if (body.length > 0) rec.json = safeJson(body);
    this.requests.push(rec);
    if (this.o.apiKey && req.headers['x-api-key'] !== this.o.apiKey) return json(res, 401, { message: 'unauthorized' });
    if (op === 'unknown') return json(res, 404, { message: 'not found' });
    const fault = this.takeFault(op);
    if (fault === 'hang') return;
    if (fault && typeof fault === 'object') return json(res, fault.status, { message: 'injected' });

    if (op === 'templates') return json(res, 200, this.templates);
    if (op === 'create') {
      const vm = await this.createVm(rec.json);
      if (!vm) return json(res, 400, { message: 'bad request' });
      if (fault === 'hang-after-create') return;
      return json(res, 201, {
        sandboxID: vm.id,
        templateID: vm.templateID,
        clientID: 'fake',
        envdVersion: '0.2.0',
        envdAccessToken: vm.token,
        domain: 'fake.e2b.invalid',
      });
    }
    if (op === 'list') {
      const want = parseMetadataQuery(query.metadata ?? '');
      const out = [...this.vms.values()]
        .filter((vm) => Object.entries(want).every(([k, v]) => vm.metadata[k] === v))
        .map((vm) => ({
          sandboxID: vm.id,
          templateID: vm.templateID,
          clientID: 'fake',
          metadata: vm.metadata,
          state: 'running',
        }));
      return json(res, 200, out);
    }
    const id = decodeURIComponent(path.slice('/sandboxes/'.length));
    if (!this.vms.has(id)) return json(res, 404, { message: 'not found' });
    await this.removeVm(id);
    res.writeHead(204).end();
  }

  private async createVm(body: unknown): Promise<FakeVm | null> {
    const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const t = this.templates.find((x) => x.templateID === b.templateID || x.aliases.includes(String(b.templateID)));
    if (!t) return null;
    const network = (b.network ?? {}) as { allowOut?: unknown; denyOut?: unknown };
    const closed =
      b.allow_internet_access === false || (Array.isArray(network.denyOut) && network.denyOut.includes('0.0.0.0/0'));
    const ownNet = closed && !this.o.leaveNetworkOpen;
    const id = `i${randomBytes(10).toString('hex')}`;
    const dir = join(this.root, id);
    const home = join(dir, 'home');
    await mkdir(join(home, 'asf'), { recursive: true });
    const ns = await startNsVm(home, ownNet);
    const metadata: Record<string, string> = {};
    for (const [k, v] of Object.entries((b.metadata ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string') metadata[k] = v;
    }
    const vm: FakeVm = {
      id,
      token: b.secure === true ? randomBytes(16).toString('hex') : '',
      templateID: t.templateID,
      metadata,
      allowOut: Array.isArray(network.allowOut)
        ? network.allowOut.filter((x): x is string => typeof x === 'string')
        : [],
      dir,
      ns,
      loUp: ownNet ? await loopbackUp(ns) : false,
      procs: new Map(),
      streams: new Set(),
      forward: null,
    };
    if (vm.token) this.issuedTokens.add(vm.token);
    this.vms.set(id, vm);
    return vm;
  }

  private async removeVm(id: string): Promise<void> {
    const vm = this.vms.get(id);
    if (!vm) return;
    this.vms.delete(id);
    if (vm.forward) {
      vm.forward.proc.kill('SIGKILL');
      vm.forward.server.close();
    }
    await stopNsVm(vm.ns);
    for (const p of vm.procs.values()) p.kill('SIGKILL');
    await rm(vm.dir, { recursive: true, force: true });
    await rm(`${vm.dir}.sock`, { force: true });
  }

  // ---- envd ----

  private async envd(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    query: Record<string, string>,
    sandboxId: string,
    body: Buffer,
  ): Promise<void> {
    const method = req.method ?? 'GET';
    const user = basicUser(req.headers.authorization) ?? query.username;
    const op: FakeOp | 'unknown' =
      path === '/process.Process/Start'
        ? 'start'
        : path === '/process.Process/SendSignal'
          ? 'signal'
          : path === '/files' && method === 'POST'
            ? 'upload'
            : path === '/files' && method === 'GET'
              ? 'download'
              : 'unknown';
    const rec: RecordedRequest = { api: 'envd', op, method, path, query, sandboxId };
    if (user) rec.user = user;
    this.requests.push(rec);
    const vm = this.vms.get(sandboxId);
    // E2B's proxy answers 502 for a sandbox it cannot route to.
    if (!vm) return json(res, 502, { message: 'sandbox not found' });
    if (vm.token && req.headers['x-access-token'] !== vm.token) return json(res, 401, { message: 'unauthorized' });
    if (op === 'unknown') return json(res, 404, { message: 'not found' });
    const fault = this.takeFault(op);
    if (fault === 'hang') return;
    if (fault && typeof fault === 'object') return json(res, fault.status, { code: 'internal', message: 'injected' });

    if (op === 'start') {
      let msg: unknown;
      try {
        msg = readEnvelopes(body).messages[0]?.body;
      } catch {
        return json(res, 400, { code: 'invalid_argument', message: 'bad envelope' });
      }
      rec.json = msg;
      return this.startProcess(vm, user ?? 'asf', msg, res, fault === 'vanish-after-start');
    }
    if (op === 'signal') {
      rec.json = safeJson(body);
      const pid = Number((rec.json as { process?: { pid?: unknown } })?.process?.pid);
      vm.procs.get(pid)?.kill('SIGKILL');
      return json(res, 200, {});
    }
    const target = await this.vmPath(vm, query.path ?? '');
    if (!target) return json(res, 400, { message: 'path outside the fake VM home' });
    if (op === 'upload') {
      const content = parseMultipartFile(body, req.headers['content-type'] ?? '');
      if (!content) return json(res, 400, { message: 'bad multipart' });
      rec.bytes = content;
      if (fault === 'cut-upload') {
        req.socket.destroy();
        return;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(
        target,
        fault === 'truncate-upload' ? content.subarray(0, Math.floor(content.length / 2)) : content,
      );
      return json(res, 200, [{ name: target.split('/').pop(), type: 'file', path: query.path }]);
    }
    const st = await lstat(target).catch(() => null);
    if (!st?.isFile()) return json(res, 404, { message: 'not found' });
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(await readFile(target));
  }

  /** Maps an absolute in-VM path under /home to this machine; null if outside or through a symlink. */
  private async vmPath(vm: FakeVm, p: string): Promise<string | null> {
    if (!p.startsWith(`${RUN_HOME}/`) || p.includes('\0')) return null;
    const segs = p.slice('/home/'.length).split('/');
    if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
    let cur = join(vm.dir, 'home');
    for (const s of segs) {
      cur = join(cur, s);
      const st = await lstat(cur).catch(() => null);
      if (st?.isSymbolicLink()) return null;
    }
    return cur;
  }

  private startProcess(vm: FakeVm, user: string, msg: unknown, res: ServerResponse, vanish: boolean): void {
    const p = ((msg as { process?: unknown })?.process ?? {}) as {
      cmd?: string;
      args?: string[];
      envs?: Record<string, string>;
      cwd?: string;
    };
    res.writeHead(200, { 'content-type': 'application/connect+json' });
    const send = (m: unknown) => res.write(connectEnvelope(0, m));
    const finish = (exitCode: number, exited: boolean, status: string) => {
      // protobuf JSON: zero and false values are omitted.
      const end: Record<string, unknown> = { status };
      if (exitCode !== 0) end.exitCode = exitCode;
      if (exited) end.exited = true;
      send({ event: { end } });
      res.end(connectEnvelope(0x02, {}));
    };
    if (user === 'root') {
      void this.lockdown(vm, p.cmd ?? '', p.args ?? []).then((ok) => {
        send({ event: { start: { pid: 1 } } });
        if (!ok)
          send({ event: { data: { stderr: Buffer.from('fake: root runs only the lockdown\n').toString('base64') } } });
        finish(ok ? 0 : 126, true, ok ? 'exit status 0' : 'exit status 126');
      });
      return;
    }
    const cwd = p.cwd ?? RUN_HOME;
    const child = spawn(
      'nsenter',
      [
        ...nsenterArgs(vm.ns, 'all'),
        '/bin/sh',
        '-c',
        'cd -- "$0" || exit 1; exec "$@"',
        cwd,
        p.cmd ?? '',
        ...(p.args ?? []),
      ],
      {
        env: { ...ENVD_DEFAULT_ENV, HOME: RUN_HOME, E2B_SANDBOX: 'true', E2B_SANDBOX_ID: vm.id, ...(p.envs ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const pid = child.pid ?? 0;
    vm.procs.set(pid, child);
    vm.streams.add(res);
    send({ event: { start: { pid } } });
    child.stdout?.on('data', (c: Buffer) => send({ event: { data: { stdout: c.toString('base64') } } }));
    child.stderr?.on('data', (c: Buffer) => send({ event: { data: { stderr: c.toString('base64') } } }));
    child.on('close', (code, signal) => {
      vm.procs.delete(pid);
      vm.streams.delete(res);
      if (res.destroyed) return;
      if (code !== null) finish(code, true, `exit status ${code}`);
      else finish(-1, false, `signal: ${signal ?? 'killed'}`);
    });
    res.on('close', () => {
      if (!res.writableFinished) child.kill('SIGKILL');
    });
    if (vanish) setTimeout(() => void this.vanish(vm.id), 300);
  }

  /** The template's lockdown, emulated: checks its arguments and opens the one allowed destination. */
  private async lockdown(vm: FakeVm, cmd: string, args: string[]): Promise<boolean> {
    if (cmd !== LOCKDOWN_BIN || args.length !== 3) return false;
    const [ip = '', portText = '', caB64 = ''] = args;
    const port = Number(portText);
    const caPem = Buffer.from(caB64, 'base64').toString('utf8');
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !Number.isInteger(port) || !caPem.includes('BEGIN CERTIFICATE'))
      return false;
    let forwarding = false;
    // Only an address the create request allowed, only when the VM has its own network.
    if (vm.ns.ownNet && vm.loUp && vm.allowOut.includes(ip) && ip.startsWith('127.') && !vm.forward) {
      forwarding = await this.forward(vm, ip, port);
    }
    this.lockdowns.set(vm.id, { ip, port, caPem, forwarding });
    return true;
  }

  private async forward(vm: FakeVm, ip: string, port: number): Promise<boolean> {
    const sock = `${vm.dir}.sock`;
    const server = createNetServer((c) => {
      const up = connect(port, ip);
      c.pipe(up).pipe(c);
      c.on('error', () => up.destroy());
      up.on('error', () => c.destroy());
    });
    await new Promise<void>((r) => server.listen(sock, r));
    const proc = spawn(
      'nsenter',
      [...nsenterArgs(vm.ns, 'net'), process.execPath, '-e', FORWARDER, ip, String(port), sock],
      {
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const ready = await new Promise<boolean>((r) => {
      const t = setTimeout(() => r(false), 5000);
      proc.stdout?.on('data', (c: Buffer) => {
        if (c.toString().includes('ready')) {
          clearTimeout(t);
          r(true);
        }
      });
      proc.on('exit', () => r(false));
    });
    vm.forward = { proc, server };
    return ready;
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.concat(chunks)));
  });
}

function safeJson(b: Buffer): unknown {
  try {
    return JSON.parse(b.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function basicUser(h: string | undefined): string | undefined {
  if (!h?.startsWith('Basic ')) return undefined;
  return Buffer.from(h.slice(6), 'base64').toString('utf8').split(':')[0];
}

/** E2B's metadata filter: URL-encoded `k1=v1&k2=v2`, each key and value URL-encoded again. */
function parseMetadataQuery(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of q.split('&').filter(Boolean)) {
    const [k = '', v = ''] = pair.split('=');
    out[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return out;
}

/** The content of the first part of a multipart/form-data body (field `file`). */
function parseMultipartFile(body: Buffer, contentType: string): Buffer | null {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const boundary = m?.[1] ?? m?.[2];
  if (!boundary) return null;
  const delim = Buffer.from(`--${boundary}`);
  const start = body.indexOf(delim);
  if (start < 0) return null;
  const headEnd = body.indexOf('\r\n\r\n', start);
  if (headEnd < 0) return null;
  const head = body.subarray(start, headEnd).toString('utf8');
  if (!/name="file"/.test(head)) return null;
  const end = body.indexOf(Buffer.from(`\r\n--${boundary}`), headEnd + 4);
  if (end < 0) return null;
  return body.subarray(headEnd + 4, end);
}

/** True when `s` appears anywhere in the VM's files (the "no credential in the VM" check). */
export async function vmFilesContain(home: string, needle: string): Promise<string[]> {
  const hits: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && (await readFile(p)).includes(needle)) hits.push(p);
    }
  };
  if (existsSync(home)) await walk(home);
  return hits;
}
