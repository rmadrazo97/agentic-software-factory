// Keeping the seat listener out of the microVM (plan §3.1, inv-48, inv-51).
//
// One Envoy per run has two listeners on two ports. The microVM's one allowed destination is the
// sandbox listener's address *and port*; the seat listener tunnels to the model and login hosts
// unread, so a microVM that could reach it would have an unread way out. The network rule itself
// is the E2B adapter's (one destination) and the seat box's firewall (static: `seatPort`). What
// this module enforces, on the service side of the `Sandbox` seam, is that nothing the service
// hands the microVM names the seat listener or carries a seat-side secret:
//
// - `create` is refused unless `opts.proxy` is a well-formed proxy URL on another port;
// - `exec` is refused when its environment names the seat listener, or when its argv,
//   environment or stdin carries a protected secret (the run token);
// - `putFiles` is refused into the harness folder, and a tar that carries a protected secret
//   fails before the sandbox sees its end.
//
// It is a decorator over any `Sandbox` (E2B, or FakeSandbox in tests): it reads no file and
// opens no connection itself.

import type { Readable } from 'node:stream';
import { Transform, type TransformCallback } from 'node:stream';
import {
  type Delivered,
  type Egress,
  type ExecReq,
  type ExecRes,
  type ProxySpec,
  pathSegments,
  type Refusal,
  SANDBOX_CREATE_RULES,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
  type SeatListener,
  STEP_DIRS,
} from '@asf/seams';

const SECRET_MIN_LENGTH = 16;

/** `host:port` of an `http(s)://host:port` proxy URL with an explicit port and no credentials. */
export function proxyEndpoint(url: string): { host: string; port: number } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username !== '' || u.password !== '' || u.hostname === '' || u.port === '') return null;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') return null;
  const port = Number(u.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: u.hostname, port };
}

function validSeat(seat: SeatListener): void {
  if (!Number.isInteger(seat.port) || seat.port < 1 || seat.port > 65535) throw new TypeError('seat port invalid');
  if (!/^[A-Za-z0-9.:[\]-]{1,253}$/.test(seat.host)) throw new TypeError('seat host invalid');
}

/**
 * Refusals for the microVM's proxy: missing, malformed, or the seat listener's port. The port
 * alone decides (both listeners are on one Envoy; which address the microVM sees it on is the
 * adapter's), so a sandbox proxy on the seat port is refused whatever its host.
 */
export function checkSandboxProxy(spec: ProxySpec | undefined, seat: SeatListener): Refusal[] {
  validSeat(seat);
  if (!spec) {
    return [
      { rule: SANDBOX_CREATE_RULES.proxyRequired, message: 'the microVM needs its sandbox listener as its proxy' },
    ];
  }
  const ep = proxyEndpoint(spec.url);
  if (!ep) {
    return [{ rule: SANDBOX_CREATE_RULES.badProxy, message: 'the sandbox proxy is not http(s)://host:port' }];
  }
  if (ep.port === seat.port) {
    return [{ rule: SANDBOX_CREATE_RULES.seatListener, message: 'the sandbox proxy is the seat listener' }];
  }
  return [];
}

/** True when `value` names the seat listener (`<host>:<seatPort>` in any form, e.g. a proxy URL). */
export function mentionsSeatListener(value: string, seat: SeatListener): boolean {
  return new RegExp(`[A-Za-z0-9.\\]-]:${seat.port}(?![0-9])`).test(value);
}

const PROXY_VARS = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'] as const;

/** True for a proxy variable name, in either case (`https_proxy` counts). */
export function isProxyVar(name: string): boolean {
  return (PROXY_VARS as readonly string[]).includes(name.toUpperCase());
}

/**
 * The proxy variables of the harness in the seat box: every request through the seat listener,
 * except loopback (the MCP door, reached over the `ssh -R` forward). Set by the seat-box host
 * only, never by a `LaunchPlan` and never in a sandbox exec.
 */
export function seatHarnessEnv(seat: SeatListener): Record<string, string> {
  validSeat(seat);
  const host = seat.host.includes(':') && !seat.host.startsWith('[') ? `[${seat.host}]` : seat.host;
  const url = `http://${host}:${seat.port}`;
  const noProxy = '127.0.0.1,localhost,::1';
  return { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url, NO_PROXY: noProxy, no_proxy: noProxy };
}

function underHarness(rel: string): boolean {
  const segs = pathSegments(rel);
  return segs === null || segs[0] === STEP_DIRS.harness;
}

export interface SeatGuardOptions {
  seat: SeatListener;
}

/** The microVM side of the seat box: a `Sandbox` decorator (see the file header). */
export class SeatGuardedSandbox implements Sandbox {
  readonly adapter: string;
  private readonly secrets = new Map<string, number>();

  constructor(
    private readonly inner: Sandbox,
    private readonly opts: SeatGuardOptions,
  ) {
    validSeat(opts.seat);
    this.adapter = inner.adapter;
  }

  /**
   * Refuses `secret` (the step's run token) in anything sent to the microVM until the returned
   * release is called. Counted, so two holders of one secret release independently.
   */
  protect(secret: string): () => void {
    if (secret.length < SECRET_MIN_LENGTH) throw new TypeError('a protected secret has at least 16 characters');
    this.secrets.set(secret, (this.secrets.get(secret) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const n = (this.secrets.get(secret) ?? 1) - 1;
      if (n <= 0) this.secrets.delete(secret);
      else this.secrets.set(secret, n);
    };
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return this.inner.delivers();
  }

  async create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle> {
    const refusals = checkSandboxProxy(opts.proxy, this.opts.seat);
    if (refusals.length > 0) throw new SandboxRefused(refusals);
    return this.inner.create(runId, stepId, opts);
  }

  async putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    if (underHarness(destRel)) {
      tar.destroy();
      throw new SandboxError('bad-tar', 'refused: the harness folder is never in the microVM');
    }
    if (this.secrets.size === 0) return this.inner.putFiles(h, tar, destRel);
    const scan = new SecretScan([...this.secrets.keys()].flatMap(secretForms));
    tar.on('error', (e) => scan.destroy(e));
    return this.inner.putFiles(h, tar.pipe(scan), destRel);
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    if (underHarness(req.cwdRel)) throw new SandboxError('internal', 'refused: exec in the harness folder');
    for (const [k, v] of Object.entries(req.env)) {
      if (mentionsSeatListener(v, this.opts.seat)) {
        throw new SandboxError('internal', `refused: ${k} names the seat listener`);
      }
    }
    if (this.secrets.size > 0) {
      const texts = [...req.argv, ...Object.keys(req.env), ...Object.values(req.env), req.stdin ?? ''];
      for (const s of [...this.secrets.keys()].flatMap(secretForms)) {
        if (texts.some((t) => t.includes(s))) throw new SandboxError('internal', 'refused: a protected secret in exec');
      }
    }
    return this.inner.exec(h, req);
  }

  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    return this.inner.getFiles(h, what);
  }

  destroy(h: SandboxHandle): Promise<void> {
    return this.inner.destroy(h);
  }

  list(runId?: string): Promise<SandboxHandle[]> {
    return this.inner.list(runId);
  }
}

/**
 * A protected secret and its common encodings (review m8, defence in depth only: the primary
 * control is that the model has no tool that reads the seat box). Hex (both cases), and base64 and
 * base64url at each of the three byte alignments a longer encoded blob can put it at, cut to the
 * characters that depend on the secret's bytes alone.
 */
export function secretForms(secret: string): string[] {
  const raw = Buffer.from(secret, 'utf8');
  const out = new Set<string>([secret, raw.toString('hex'), raw.toString('hex').toUpperCase()]);
  for (let k = 0; k < 3; k += 1) {
    const enc = Buffer.concat([Buffer.alloc(k), raw])
      .toString('base64')
      .replace(/=+$/, '');
    // Leading characters mix in the k bytes before it; a trailing partial group, the bytes after.
    const head = k === 0 ? 0 : k + 1;
    const tail = (k + raw.length) % 3 === 0 ? 0 : 1;
    const core = enc.slice(head, enc.length - tail);
    if (core.length >= 16) {
      out.add(core);
      out.add(core.replace(/\+/g, '-').replace(/\//g, '_'));
    }
  }
  return [...out];
}

/** Passes bytes through and fails the stream on the first protected secret, across chunk edges. */
class SecretScan extends Transform {
  private readonly needles: Buffer[];
  private readonly keep: number;
  private tail = Buffer.alloc(0);

  constructor(secrets: string[]) {
    super();
    this.needles = secrets.map((s) => Buffer.from(s, 'utf8'));
    this.keep = Math.max(...this.needles.map((n) => n.length)) - 1;
  }

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    const window = Buffer.concat([this.tail, chunk]);
    if (this.needles.some((n) => window.includes(n))) {
      cb(new SandboxError('bad-tar', 'refused: a protected secret in a tar for the microVM'));
      return;
    }
    this.tail = window.subarray(Math.max(0, window.length - this.keep));
    cb(null, chunk);
  }
}
