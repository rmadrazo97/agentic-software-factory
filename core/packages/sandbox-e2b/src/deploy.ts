// Deployment config → `E2bSandbox` (plan-v0.6 §5 `DeployConfig.sandbox`, `DeployConfig.proxy`).
// The adapter imports seams only, so the input is the structural part of `@asf/api`'s
// `DeployConfig` it reads; wiring passes the whole config. Bad config throws `E2bConfigError`
// with fixed text (never a path's content, a key or a URL's credentials).
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { E2bSandbox, type E2bSandboxOptions } from './adapter.js';
import { validPort } from './checks.js';
import type { E2bClient } from './client.js';
import { HttpE2bClient } from './http-client.js';
import { DEFAULT_HOST_PROBE_PORTS, DEFAULT_PROBES } from './vm.js';

/** What this adapter reads of `DeployConfig` (`@asf/api`); the real type is assignable to it. */
export interface E2bDeployInput {
  sandbox: {
    adapter: 'e2b';
    e2bUrl: string;
    envdUrl?: string;
    templateId: string;
    templateDigest: string;
    apiKeyPath?: string;
  } | null;
  proxy: { seatPort: number } | null;
  /** Review m9: the seat box's address, probed from inside on every `create` when set. */
  seatBox?: { address?: string } | undefined;
}

export class E2bConfigError extends Error {
  override readonly name = 'E2bConfigError';
}

/** A template ID or build: what E2B issues, no path, space or control character. */
const TEMPLATE_RE = /^[A-Za-z0-9._@:-]{1,128}$/;
const API_KEY_MAX_BYTES = 4096;

/**
 * The adapter's options from deployment config, or null when the deployment has no sandbox or
 * no proxy (then no run starts: `isolation-unavailable` / `proxy-required`). `seatPort` is the
 * seat listener's: refused as a sandbox proxy and probed from inside (inv-48).
 */
export function e2bSandboxOptionsFromDeploy(
  deploy: E2bDeployInput,
  deps: { client: E2bClient } & Partial<
    Omit<E2bSandboxOptions, 'client' | 'templateId' | 'templateDigest' | 'seatPort'>
  >,
): E2bSandboxOptions | null {
  const sb = deploy.sandbox;
  if (!sb || !deploy.proxy) return null;
  if (sb.adapter !== 'e2b') throw new E2bConfigError('deploy.sandbox.adapter is not e2b');
  if (!TEMPLATE_RE.test(sb.templateId)) throw new E2bConfigError('deploy.sandbox.templateId is not a template ID');
  if (!TEMPLATE_RE.test(sb.templateDigest)) {
    throw new E2bConfigError('deploy.sandbox.templateDigest is not a template build');
  }
  let seatPort: number;
  try {
    seatPort = validPort(deploy.proxy.seatPort, 'deploy.proxy.seatPort');
  } catch {
    throw new E2bConfigError('deploy.proxy.seatPort is not a TCP port');
  }
  // Review m9: the seat box holds the login; a microVM must not reach it on any host probe port.
  const seatBoxAddress = deploy.seatBox?.address;
  let probes = deps.probes;
  if (seatBoxAddress !== undefined) {
    if (isIP(seatBoxAddress) !== 4) throw new E2bConfigError('deploy.seatBox.address is not an IPv4 address');
    probes = [
      ...(deps.probes ?? DEFAULT_PROBES),
      ...DEFAULT_HOST_PROBE_PORTS.map((port) => ({ host: seatBoxAddress, port })),
    ];
  }
  return {
    ...deps,
    ...(probes ? { probes } : {}),
    templateId: sb.templateId,
    templateDigest: sb.templateDigest,
    seatPort,
  };
}

/** `e2bUrl` or `envdUrl` as a base URL: http(s), no credentials, query or fragment. */
export function checkE2bUrl(raw: string, key: 'e2bUrl' | 'envdUrl' = 'e2bUrl'): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new E2bConfigError(`deploy.sandbox.${key} is not a URL`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new E2bConfigError(`deploy.sandbox.${key} is not http(s)`);
  if (u.username || u.password) throw new E2bConfigError(`deploy.sandbox.${key} must not carry credentials`);
  if (u.search || u.hash) throw new E2bConfigError(`deploy.sandbox.${key} must have no query or fragment`);
  return u.toString().replace(/\/+$/, '');
}

/**
 * The E2B API key from `apiKeyPath`: a regular file (not a link) of this process's user, mode
 * 0600 or stricter, one printable token. The key goes to the control plane only (client.ts).
 */
export async function readApiKey(path: string): Promise<string> {
  const refuse = (why: string): never => {
    throw new E2bConfigError(`deploy.sandbox.apiKeyPath: ${why}`);
  };
  // O_NOFOLLOW, then fstat of what was opened: a link is refused and nothing is swapped in between.
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() =>
    refuse('cannot be read'),
  );
  let text: string;
  try {
    const st = await fh.stat();
    if (!st.isFile()) refuse('is not a regular file');
    if ((st.mode & 0o077) !== 0) refuse('must not be readable by group or others (0600)');
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) refuse('is not owned by the service user');
    if (st.size > API_KEY_MAX_BYTES) refuse('is too large');
    text = await fh.readFile('utf8');
  } finally {
    await fh.close();
  }
  const key = text.trim();
  if (key === '' || !/^[\x21-\x7e]+$/.test(key)) refuse('does not hold one key');
  return key;
}

/**
 * The adapter for a deployment: the HTTP client on `e2bUrl` and, when set, `envdUrl` (with the key when `apiKeyPath` is
 * set) and the pinned template. Null when the deployment has no sandbox or no proxy.
 */
export async function createE2bSandbox(
  deploy: E2bDeployInput,
  o: Partial<Omit<E2bSandboxOptions, 'client' | 'templateId' | 'templateDigest' | 'seatPort'>> & {
    fetch?: typeof fetch;
  } = {},
): Promise<E2bSandbox | null> {
  const sb = deploy.sandbox;
  if (!sb || !deploy.proxy) return null;
  const apiUrl = checkE2bUrl(sb.e2bUrl);
  const envdUrl = sb.envdUrl === undefined ? undefined : checkE2bUrl(sb.envdUrl, 'envdUrl');
  const apiKey = sb.apiKeyPath !== undefined ? await readApiKey(sb.apiKeyPath) : undefined;
  const { fetch: f, ...rest } = o;
  const client = new HttpE2bClient({
    apiUrl,
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(envdUrl !== undefined ? { envdUrl: () => envdUrl } : {}),
    ...(f ? { fetch: f } : {}),
  });
  const opts = e2bSandboxOptionsFromDeploy(deploy, { ...rest, client });
  return opts ? new E2bSandbox(opts) : null;
}
