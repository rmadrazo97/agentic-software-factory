// Host-name and address rules shared by the plan, the renderer's checks and the reference proxy.
import { isIP } from 'node:net';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Forms `inet_aton` (and so many resolvers) read as an IPv4 address: 1.2.3.4, 127.1, 0x7f.1, 2130706433.
// Any number of parts (wider than inet_aton's four, so narrower as a rule), as the `open` guard.
const INET_ATON = /^(?:0x[0-9a-f]*|[0-9]+)(?:\.(?:0x[0-9a-f]*|[0-9]+))*\.?$/i;
/**
 * Names that only ever mean "this machine" or "this network", whatever DNS says. All of `.arpa`
 * (reverse zones, `home.arpa`): infrastructure, never a destination a run needs. The renderer's
 * `open` guard is built from this list, so the two cannot drift.
 */
export const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'arpa', 'lan'] as const;

/**
 * Why `raw` is not a plain public host name, or null when it is. A listed host is a lowercase
 * fully-qualified DNS name: no wildcard, port, path, user part, IP literal or single label
 * (inv-53). The caller has already lowercased; an uppercase letter here is refused too.
 */
export function hostProblem(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return 'empty';
  if (raw.length > 253) return 'longer than 253 characters';
  if (raw.includes('*')) return 'a wildcard';
  if (raw.includes(':') || raw.startsWith('[')) return isIP(raw.replace(/^\[|\]$/g, '')) ? 'an IP literal' : 'a port';
  if (/[/?#@\\]/.test(raw)) return 'a path, query or user part';
  if (isIP(raw) !== 0 || INET_ATON.test(raw)) return 'an IP literal';
  const labels = raw.split('.');
  if (labels.length < 2) return 'a single label';
  if (!labels.every((l) => LABEL.test(l))) return 'not a DNS name';
  const last = labels[labels.length - 1] ?? '';
  if (/^[0-9]+$/.test(last)) return 'an IP literal';
  if (LOCAL_SUFFIXES.some((s) => raw === s || raw.endsWith(`.${s}`))) return 'a local-only name';
  return null;
}

/** Lowercases and drops one trailing dot; validation happens after. */
export function normaliseHost(raw: string): string {
  const h = String(raw).trim().toLowerCase();
  return h.endsWith('.') ? h.slice(0, -1) : h;
}

function v4ToInt(a: string): number {
  return a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}

// Never a destination, whatever a name resolves to: private, shared, loopback, link-local (and so
// the metadata address 169.254.169.254), benchmarking, documentation, multicast and reserved.
const DENIED_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/**
 * True when `address` may be dialled: a public IPv4 address. Every IPv6 address is refused (the
 * proxy resolves IPv4 only, as the rendered Envoy's `V4_ONLY`), as is anything that is not an IP.
 */
export function isPublicIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const n = v4ToInt(address);
  return !DENIED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (v4ToInt(base) & mask) >>> 0;
  });
}

/**
 * Splits a request authority (`host:port`, `[v6]:port`, `host`) into lowercase host and port.
 * Null when it is malformed. `defaultPort` applies when no port is written.
 */
export function splitAuthority(authority: string, defaultPort: number): { host: string; port: number } | null {
  const a = authority.trim().toLowerCase();
  let host: string;
  let portText: string | undefined;
  if (a.startsWith('[')) {
    const end = a.indexOf(']');
    if (end < 0) return null;
    host = a.slice(1, end);
    const rest = a.slice(end + 1);
    if (rest !== '' && !rest.startsWith(':')) return null;
    portText = rest === '' ? undefined : rest.slice(1);
  } else {
    const parts = a.split(':');
    if (parts.length > 2) return null;
    host = parts[0] ?? '';
    portText = parts[1];
  }
  if (host === '') return null;
  if (portText === undefined) return { host, port: defaultPort };
  if (!/^[0-9]{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  if (port < 1 || port > 65535) return null;
  return { host, port };
}
