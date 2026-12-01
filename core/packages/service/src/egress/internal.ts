// Which denied destinations are internal (plan-v0.6 §3.5): the service, Postgres, the host, the
// metadata address and other sandboxes. A denied host is what a hostile run asked for, so this
// reads the raw value the proxy reports and marks `internal` only on evidence: an IP literal in a
// non-public range (in any form a resolver reads: `127.1`, `0x7f.1`, `2130706433`, `[::1]`), a
// name that only ever means this machine or network, or one of the deployment's own host names.
import { BlockList, isIP } from 'node:net';

const V4_INTERNAL: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const V6_INTERNAL: [string, number][] = [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  // NAT64 and 6to4 carry an IPv4 address: anything there may be an internal one.
  ['64:ff9b::', 96],
  ['2002::', 16],
];

const BLOCKED = new BlockList();
for (const [a, p] of V4_INTERNAL) BLOCKED.addSubnet(a, p, 'ipv4');
for (const [a, p] of V6_INTERNAL) BLOCKED.addSubnet(a, p, 'ipv6');

/** Names that only ever mean this machine or this network, whatever DNS says. */
const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa', 'in-addr.arpa', 'ip6.arpa', 'lan'];
// Numeric IPv4 forms a resolver reads (`inet_aton`): 127.1, 0x7f.1, 2130706433.
const INET_ATON = /^(?:0x[0-9a-f]*|[0-9]+)(?:\.(?:0x[0-9a-f]*|[0-9]+)){0,3}$/i;

function normalise(raw: string): string {
  let h = String(raw).trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  return h.endsWith('.') ? h.slice(0, -1) : h;
}

/** The address an IP literal means, or null when `h` is not one. */
function literalAddress(h: string): { address: string; family: 'ipv4' | 'ipv6' } | null {
  const plain = h.replace(/%.*$/, '');
  const f = isIP(plain);
  if (f === 4) return { address: plain, family: 'ipv4' };
  if (f === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain)?.[1];
    return mapped ? { address: mapped, family: 'ipv4' } : { address: plain, family: 'ipv6' };
  }
  if (!INET_ATON.test(h)) return null;
  try {
    const host = new URL(`http://${h}/`).hostname;
    return isIP(host) === 4 ? { address: host, family: 'ipv4' } : null;
  } catch {
    return null;
  }
}

/** The host part of a URL-ish deployment value (`http://10.0.0.5:3000`, `host:port`, `host`). */
export function hostOf(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const u = new URL(value.includes('://') ? value : `http://${value}`);
    const h = normalise(u.hostname);
    return h === '' ? null : h;
  } catch {
    return null;
  }
}

/**
 * True when a denied destination is internal. `known` are the deployment's own names and
 * addresses (the proxy's listen host, the E2B control plane, Postgres), compared as normalised.
 */
export function isInternalDestination(raw: string, known: ReadonlySet<string>): boolean {
  if (typeof raw !== 'string') return false;
  const h = normalise(raw);
  if (h === '') return false;
  if (known.has(h)) return true;
  const lit = literalAddress(h);
  if (lit) return BLOCKED.check(lit.address, lit.family) || known.has(lit.address);
  // A single label is a compose service, a host alias or a search-domain name: never public.
  if (!h.includes('.')) return true;
  return LOCAL_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}
