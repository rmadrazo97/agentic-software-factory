// Fail-closed checks and the one request builder (plan-v0.6 §3.2, inv-48 to inv-50).
import { X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { type ProxySpec, type Refusal, readTar, SANDBOX_CREATE_RULES } from '@asf/seams';
import type { E2bCreateRequest, E2bOwnerTag, E2bTemplate } from './client.js';

export const ID_RE = /^[A-Za-z0-9-]+$/;

// ---- KVM ----

/** Linux's `/dev/kvm`: misc character device 10:232. */
const KVM_MAJOR = 10;
const KVM_MINOR = 232;

/**
 * True only when `path` is the KVM character device (10:232) and this process can open it
 * read-write. A regular file, `/dev/null` or a missing path is false (decision 18: fail closed).
 */
export async function kvmUsable(path = '/dev/kvm'): Promise<boolean> {
  try {
    const st = await stat(path);
    if (!st.isCharacterDevice()) return false;
    const rdev = st.rdev;
    const major = (rdev >> 8) & 0xfff;
    const minor = (rdev & 0xff) | ((rdev >> 12) & 0xfff00);
    if (major !== KVM_MAJOR || minor !== KVM_MINOR) return false;
    const fh = await open(path, constants.O_RDWR);
    await fh.close();
    return true;
  } catch {
    return false;
  }
}

// ---- proxy ----

export interface ProxyTarget {
  /** IPv4 literal: the one address the microVM may reach (no resolver inside, inv-48). */
  ip: string;
  port: number;
  caPem: string;
}

/**
 * Parses `opts.proxy` (refusal codes as `SANDBOX_CREATE_RULES`):
 * - absent: `proxy-required` (no sandbox without its run's proxy, inv-47);
 * - not `http://<IPv4>:<port>` (a name would need a resolver in the VM, a path or credentials
 *   have no place), or a CA that is not one X.509 CA certificate or carries a private key:
 *   `bad-proxy`;
 * - on the seat listener's port: `seat-listener` (the microVM would get the seat box's unread
 *   tunnel to the model host, inv-48). The port alone decides, whatever the address, as both
 *   listeners are on one Envoy.
 */
export function checkProxy(
  proxy: ProxySpec | undefined,
  seatPort?: number,
): { target: ProxyTarget } | { refusal: Refusal } {
  if (!proxy) {
    return {
      refusal: {
        rule: SANDBOX_CREATE_RULES.proxyRequired,
        message: 'no proxy: a sandbox is never created without its run proxy',
      },
    };
  }
  const refuse = (message: string) => ({ refusal: { rule: SANDBOX_CREATE_RULES.badProxy, message } });
  let u: URL;
  try {
    u = new URL(proxy.url);
  } catch {
    return refuse('proxy url is not a URL');
  }
  if (u.protocol !== 'http:') return refuse('proxy url must be http://<ipv4>:<port>');
  if (u.username || u.password) return refuse('proxy url must not carry credentials');
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return refuse('proxy url must have no path');
  if (isIP(u.hostname) !== 4) return refuse('proxy host must be an IPv4 literal');
  const port = Number(u.port);
  if (!u.port || !Number.isInteger(port) || port < 1 || port > 65535) return refuse('proxy url needs an explicit port');
  if (seatPort !== undefined && port === seatPort) {
    return {
      refusal: { rule: SANDBOX_CREATE_RULES.seatListener, message: 'the sandbox proxy is the seat listener' },
    };
  }
  if (typeof proxy.caPem !== 'string') return refuse('proxy CA does not parse');
  if (/PRIVATE KEY/.test(proxy.caPem)) return refuse('proxy CA must not contain a private key');
  const blocks = proxy.caPem.match(/-----BEGIN CERTIFICATE-----/g) ?? [];
  if (blocks.length !== 1) return refuse('proxy CA must be exactly one PEM certificate');
  try {
    const cert = new X509Certificate(proxy.caPem);
    if (!cert.ca) return refuse('proxy CA is not a CA certificate');
  } catch {
    return refuse('proxy CA does not parse');
  }
  return { target: { ip: u.hostname, port, caPem: proxy.caPem.trim() } };
}

/** A TCP port number (1 to 65535), or a `TypeError`: deployment config, checked at construction. */
export function validPort(port: number, what: string): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError(`${what} must be a TCP port`);
  return port;
}

// ---- template ----

/**
 * The template must exist with exactly the pinned build (plan §3.2 "the template digest is the
 * pinned one"). E2B identifies a built template by `buildID`; the deployment pins it as
 * `templateDigest`. `opts.image`, when given, must name the same template (ID or alias).
 */
export function checkTemplate(
  templates: E2bTemplate[],
  pin: { templateId: string; templateDigest: string },
  image: string | undefined,
): Refusal | null {
  const t = templates.find((x) => x.templateID === pin.templateId);
  if (!t) return { rule: SANDBOX_CREATE_RULES.templateMismatch, message: 'pinned template not found' };
  if (t.buildID !== pin.templateDigest) {
    return { rule: SANDBOX_CREATE_RULES.templateMismatch, message: 'template build differs from the pinned digest' };
  }
  if (image !== undefined && image !== t.templateID && !t.aliases.includes(image)) {
    return { rule: SANDBOX_CREATE_RULES.templateMismatch, message: 'requested image is not the pinned template' };
  }
  return null;
}

// ---- the create request (inv-49) ----

/**
 * Every key a create request may hold, recursively. The builder below has no parameter for a
 * host mount, Docker socket, provider secret store, MCP gateway or environment variable, and
 * tests check every request the fake E2B server received against this list.
 */
export const CREATE_REQUEST_KEYS = {
  top: ['templateID', 'timeout', 'autoPause', 'secure', 'allow_internet_access', 'network', 'metadata'],
  network: ['allowOut', 'denyOut', 'allowPublicTraffic'],
  metadata: ['asf', 'asfRunId', 'asfStepId'],
} as const;

export function buildCreateRequest(i: {
  templateId: string;
  lifetimeS: number;
  runId: string;
  stepId: string;
  proxy: ProxyTarget;
  /** `metadata.asf` (review m7). Default `v1`. */
  owner?: E2bOwnerTag;
}): E2bCreateRequest {
  return {
    templateID: i.templateId,
    timeout: i.lifetimeS,
    autoPause: false,
    secure: true,
    allow_internet_access: false,
    network: { allowOut: [i.proxy.ip], denyOut: ['0.0.0.0/0'], allowPublicTraffic: false },
    metadata: { asf: i.owner ?? 'v1', asfRunId: i.runId, asfStepId: i.stepId },
  };
}

/** Keys of `body` (a parsed create request) outside `CREATE_REQUEST_KEYS`, as dotted paths. */
export function unexpectedCreateKeys(body: unknown): string[] {
  const out: string[] = [];
  const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  for (const k of Object.keys(o)) if (!(CREATE_REQUEST_KEYS.top as readonly string[]).includes(k)) out.push(k);
  for (const sub of ['network', 'metadata'] as const) {
    const v = o[sub];
    if (typeof v !== 'object' || v === null) continue;
    for (const k of Object.keys(v)) {
      if (!(CREATE_REQUEST_KEYS[sub] as readonly string[]).includes(k)) out.push(`${sub}.${k}`);
    }
  }
  return out;
}

// ---- paths, environment, tar ----

/** Segments of a relative path, or null when it is absolute, empty, or has `.`/`..`/empty segments. */
export function relSegments(rel: string): string[] | null {
  if (rel === '' || rel.startsWith('/') || rel.includes('\0') || rel.includes('\\')) return null;
  const segs = rel.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return segs;
}

export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Validates a tar headed into the VM before upload: only files, folders and symlinks; no
 * absolute or `..` path, no `.git` segment, nothing below a symlink of the same archive. GNU tar
 * in the VM refuses `..` too; this keeps a bad archive from reaching the VM at all.
 */
export async function checkInboundTar(data: Buffer): Promise<string | null> {
  let entries: Awaited<ReturnType<typeof readTar>>;
  try {
    entries = await readTar(Readable.from([data]));
  } catch {
    return 'tar does not parse';
  }
  const links = new Set<string>();
  for (const e of entries) {
    const segs = relSegments(e.path);
    if (!segs) return 'tar entry with an unsafe path';
    if (segs.includes('.git')) return 'tar entry inside .git';
    for (let i = 1; i < segs.length; i += 1) {
      if (links.has(segs.slice(0, i).join('/'))) return 'tar entry below a symlink';
    }
    if (e.type === 'symlink') links.add(segs.join('/'));
    else if (e.type === 'other') return 'tar entry of a refused type';
  }
  return null;
}
