// The listener rule (plan-v0.8 3.1: "the service binds a private address; people reach it over
// the client's network. No public listener"). v0.1's invariant 1 bound loopback only; with
// several people the doors listen on the client's network, so this file replaces "loopback"
// with "loopback or private", checked three times: the configured address before binding, the
// bound address after, and each request's peer, Host and Origin. Pure, on `node:net` only.
import { BlockList, isIP } from 'node:net';
import type { DeployListen } from './proposed-contract.js';

export type AddressClass = 'loopback' | 'private' | 'unspecified' | 'link-local' | 'public' | 'not-ip';

function list(entries: [string, number, 'ipv4' | 'ipv6'][]): BlockList {
  const b = new BlockList();
  for (const [net, prefix, family] of entries) b.addSubnet(net, prefix, family);
  return b;
}

const LOOPBACK = list([
  ['127.0.0.0', 8, 'ipv4'],
  ['::1', 128, 'ipv6'],
]);
/** RFC 1918, RFC 6598 (shared address space, used by VPCs and overlay networks) and IPv6 ULA. */
const PRIVATE = list([
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['fc00::', 7, 'ipv6'],
]);
/** Link-local holds the cloud metadata address (169.254.169.254): never a listener or a peer. */
const LINK_LOCAL = list([
  ['169.254.0.0', 16, 'ipv4'],
  ['fe80::', 10, 'ipv6'],
]);
const UNSPECIFIED = list([
  ['0.0.0.0', 8, 'ipv4'],
  ['::', 128, 'ipv6'],
]);

/** `::ffff:10.0.0.1` → `10.0.0.1`; brackets and a zone ID are not accepted. */
function unmap(ip: string): string {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  return m?.[1] ?? ip;
}

/** Classifies an IP literal. Anything that is not one (a name, a bracketed or zoned form) is `not-ip`. */
export function classifyAddress(raw: string): AddressClass {
  const ip = unmap(raw);
  if (ip.includes('%')) return 'not-ip';
  const v = isIP(ip);
  if (v === 0) return 'not-ip';
  const family = v === 4 ? 'ipv4' : 'ipv6';
  if (UNSPECIFIED.check(ip, family)) return 'unspecified';
  if (LOOPBACK.check(ip, family)) return 'loopback';
  if (LINK_LOCAL.check(ip, family)) return 'link-local';
  if (PRIVATE.check(ip, family)) return 'private';
  return 'public';
}

export const LISTEN_REFUSALS = [
  'listen-not-ip',
  'listen-wildcard',
  'listen-public',
  'listen-link-local',
  'listen-bad-name',
] as const;
export type ListenRefusal = (typeof LISTEN_REFUSALS)[number];

/** A DNS name people may use in the `Host` header: lowercase labels, at least one dot, no IP. */
const NAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The configured listen address, before anything binds. Refusals are every problem at once.
 * Start fails on any (`main.ts`'s `listen` start error).
 */
export function checkListen(listen: DeployListen): ListenRefusal[] {
  const out: ListenRefusal[] = [];
  const c = classifyAddress(listen.host);
  if (c === 'not-ip') out.push('listen-not-ip');
  else if (c === 'unspecified') out.push('listen-wildcard');
  else if (c === 'public') out.push('listen-public');
  else if (c === 'link-local') out.push('listen-link-local');
  if (listen.host !== unmap(listen.host)) out.push('listen-not-ip');
  for (const n of listen.names) if (!NAME_RE.test(n)) out.push('listen-bad-name');
  return [...new Set(out)];
}

/** After `listen`: the socket really is on the configured address (no fallback to a wildcard). */
export function boundMatches(bound: string, listen: DeployListen): boolean {
  return classifyAddress(bound) !== 'not-ip' && sameIp(bound, listen.host);
}

function sameIp(a: string, b: string): boolean {
  const x = unmap(a);
  const y = unmap(b);
  const v = isIP(x);
  if (v === 0 || v !== isIP(y)) return false;
  const bl = new BlockList();
  bl.addAddress(y, v === 4 ? 'ipv4' : 'ipv6');
  return bl.check(x, v === 4 ? 'ipv4' : 'ipv6');
}

export type RequestRefusal = 'peer' | 'host' | 'origin';

/**
 * One request's peer, `Host` and `Origin`, against the listen address (DNS-rebinding and
 * cross-site guard). The peer must be loopback or private, and loopback only when the service
 * listens on loopback. `Host` must be the listen address or one of `names`, with the bound port.
 * Any `Origin` is refused: the CLI and MCP clients send none, a browser page always does.
 */
export function checkRequest(
  req: { remoteAddress: string | undefined; host: string | undefined; origin: string | undefined },
  listen: DeployListen,
  port: number,
): RequestRefusal | null {
  const peer = req.remoteAddress === undefined ? 'not-ip' : classifyAddress(req.remoteAddress);
  const listenClass = classifyAddress(listen.host);
  if (listenClass === 'loopback' ? peer !== 'loopback' : peer !== 'loopback' && peer !== 'private') return 'peer';
  if (!hostAllowed(req.host, listen, port)) return 'host';
  if (req.origin !== undefined) return 'origin';
  return null;
}

function hostAllowed(host: string | undefined, listen: DeployListen, port: number): boolean {
  if (host === undefined) return false;
  const h = host.toLowerCase();
  const suffix = `:${port}`;
  if (!h.endsWith(suffix)) return false;
  const name = h.slice(0, -suffix.length);
  const ip = name.startsWith('[') && name.endsWith(']') ? name.slice(1, -1) : name;
  if (isIP(ip) !== 0) return isIP(ip) === (name.startsWith('[') ? 6 : 4) && sameIp(ip, listen.host);
  if (name === 'localhost') return classifyAddress(listen.host) === 'loopback';
  return listen.names.includes(name);
}
