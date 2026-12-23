// The host firewall for the Envoy user (request ahead-v06-egress §6; plan-v0.6 inv-48's policy case
// "a listed name resolving to a private address"). Envoy's dynamic forward proxy dials whatever
// DNS answers, and nothing in the rendered config can refuse a private answer: NodeProxy checks
// after resolution, Envoy cannot. So Envoy runs as its own OS user (`EnvoyRunnerOptions.runAs`) and
// the kernel refuses that user's new connections to every non-public IPv4 range `isPublicIPv4`
// refuses (private, CGNAT, loopback, link-local and so the metadata address, …), to any address
// of the host itself, and to all of IPv6 (the config is `V4_ONLY`). Replies on connections the
// sandbox opened to Envoy, and DNS to the named resolvers, stay allowed.
//
// The rule set is data (`hostFirewall`), rendered for nftables (`renderNft`); installing it on the
// KVM host is manual (plan §11) and `probeHostFirewall` checks it is there before `EnvoyRunner`
// starts anything (fail closed). The ranges are the same as `hosts.ts`; a test proves it.
import { spawn } from 'node:child_process';
import net, { type AddressInfo, isIP } from 'node:net';

/** Every IPv4 range Envoy's user may never open a connection to (the complement of `isPublicIPv4`). */
export const NON_PUBLIC_V4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
] as const;

export const HOST_FIREWALL_TABLE = 'asf_envoy_egress';

export interface HostFirewallInput {
  /** The uid `EnvoyRunner` starts Envoy as (`runAs.uid`); never 0, never the service's own. */
  uid: number;
  /** IPv4 resolvers Envoy may reach on port 53, UDP and TCP (from `/etc/resolv.conf`). */
  resolvers: readonly string[];
  /**
   * Exact non-public destinations Envoy may reach anyway. Tests only (the contract's local
   * upstreams stand in for public hosts); a deployment passes none.
   */
  allow?: readonly { address: string; port: number }[];
  /** nftables table name. Default `HOST_FIREWALL_TABLE`. */
  table?: string;
}

/** One rule, in order; every rule matches the Envoy uid first. */
export type HostFirewallRule =
  | { why: string; verdict: 'accept'; match: { ctState: 'established,related' } }
  | { why: string; verdict: 'accept'; match: { daddr: string; proto: 'udp' | 'tcp'; dport: number } }
  | { why: string; verdict: 'reject'; match: { daddrLocal: true } }
  | { why: string; verdict: 'reject'; match: { daddrIn: readonly string[] } }
  | { why: string; verdict: 'reject'; match: { ipv6: true } };

export interface HostFirewall {
  table: string;
  uid: number;
  rules: HostFirewallRule[];
}

export class HostFirewallRefused extends Error {
  override readonly name = 'HostFirewallRefused';
  constructor(readonly problems: string[]) {
    super(`host firewall refused: ${problems.join('; ')}`);
  }
}

const TABLE_RE = /^[a-z][a-z0-9_]{0,30}$/;
const isPort = (p: number) => Number.isInteger(p) && p >= 1 && p <= 65535;

/** The rule set for one Envoy user. Pure. */
export function hostFirewall(input: HostFirewallInput): HostFirewall {
  const problems: string[] = [];
  const table = input.table ?? HOST_FIREWALL_TABLE;
  if (!Number.isInteger(input.uid) || input.uid <= 0 || input.uid > 0xfffffffe) problems.push('uid');
  if (!TABLE_RE.test(table)) problems.push('table');
  input.resolvers.forEach((r, i) => {
    if (isIP(r) !== 4) problems.push(`resolvers[${i}]`);
  });
  (input.allow ?? []).forEach((a, i) => {
    if (isIP(a.address) !== 4 || !isPort(a.port)) problems.push(`allow[${i}]`);
  });
  if (problems.length > 0) throw new HostFirewallRefused(problems);

  const rules: HostFirewallRule[] = [
    {
      why: 'replies on connections already admitted (the sandbox and seat box connect to Envoy)',
      verdict: 'accept',
      match: { ctState: 'established,related' },
    },
  ];
  for (const r of [...new Set(input.resolvers)]) {
    for (const proto of ['udp', 'tcp'] as const)
      rules.push({ why: 'the resolver Envoy uses', verdict: 'accept', match: { daddr: r, proto, dport: 53 } });
  }
  for (const a of input.allow ?? [])
    rules.push({ why: 'test upstream', verdict: 'accept', match: { daddr: a.address, proto: 'tcp', dport: a.port } });
  rules.push(
    { why: 'any address of this host (service, Postgres, E2B)', verdict: 'reject', match: { daddrLocal: true } },
    { why: 'private, shared, loopback, link-local, reserved', verdict: 'reject', match: { daddrIn: NON_PUBLIC_V4 } },
    { why: 'Envoy resolves IPv4 only', verdict: 'reject', match: { ipv6: true } },
  );
  return { table, uid: input.uid, rules };
}

/** The rule set as an `nft -f` file: deletes and recreates its own table only. */
export function renderNft(fw: HostFirewall): string {
  if (!TABLE_RE.test(fw.table) || !Number.isInteger(fw.uid) || fw.uid <= 0) throw new HostFirewallRefused(['input']);
  const who = `meta skuid ${fw.uid}`;
  const lines = fw.rules.map((r) => {
    const m = r.match;
    let body: string;
    if ('ctState' in m) body = `ct state ${m.ctState} accept`;
    else if ('dport' in m) body = `ip daddr ${m.daddr} ${m.proto} dport ${m.dport} accept`;
    else if ('daddrLocal' in m) body = 'fib daddr type local reject with icmpx type admin-prohibited';
    else if ('daddrIn' in m) body = `ip daddr { ${m.daddrIn.join(', ')} } reject with icmpx type admin-prohibited`;
    else body = 'meta nfproto ipv6 reject with icmpx type admin-prohibited';
    return `    ${who} ${body}  # ${r.why.replace(/[^A-Za-z0-9 ,()-]/g, '')}`;
  });
  return [
    `table inet ${fw.table}`,
    `delete table inet ${fw.table}`,
    `table inet ${fw.table} {`,
    '  chain envoy_out {',
    '    type filter hook output priority filter; policy accept;',
    ...lines,
    '  }',
    '}',
    '',
  ].join('\n');
}

// ---- what a microVM may reach on this host ----

export const SANDBOX_FIREWALL_TABLE = 'asf_sandbox_in';

export interface SandboxFirewallInput {
  /** The one address E2B lets every microVM reach (`DeployConfig.proxy.listenHost`). */
  listenHost: string;
  /** The seat listener's port there (`DeployConfig.proxy.seatPort`): never a microVM's. */
  seatPort: number;
  /** Ports a run's sandbox listener gets (`EnvoyRunner` takes what the kernel hands out). */
  ports: { first: number; last: number };
  /** How E2B names its microVMs' interfaces on this host (`NETWORK_VETH_PREFIX`). Default `e2b-`. */
  interfacePrefix?: string;
}

/**
 * E2B allows a microVM an address, not a port, so until the template's own firewall is up (and if
 * that ever fails) everything else on `listenHost` is one connection away: the seat listener,
 * E2B's control plane, any service bound to every address. This table closes that from the host's
 * side: what comes in on a microVM's interface for `listenHost` may only be TCP to a port a run's
 * proxy can have. It does not tell one run's proxy from another's; the VM's own firewall does.
 *
 * Matched by interface, since a sender address is the microVM's to choose, and before address
 * translation (priority -150), since E2B redirects its microVMs' TCP to a proxy of its own on this
 * host and the address asked for is gone after that.
 */
export interface SandboxFirewall {
  table: string;
  listenHost: string;
  seatPort: number;
  ports: { first: number; last: number };
  interfaces: string;
}

const PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,9}$/;

/** The rule set for the microVMs' side. Pure. */
export function sandboxFirewall(input: SandboxFirewallInput): SandboxFirewall {
  const problems: string[] = [];
  const prefix = input.interfacePrefix ?? 'e2b-';
  if (isIP(input.listenHost) !== 4) problems.push('listenHost');
  if (!isPort(input.seatPort)) problems.push('seatPort');
  const { first, last } = input.ports;
  if (!isPort(first) || !isPort(last) || first < 1024 || first > last) problems.push('ports');
  if (!PREFIX_RE.test(prefix)) problems.push('interfacePrefix');
  if (problems.length > 0) throw new HostFirewallRefused(problems);
  return {
    table: SANDBOX_FIREWALL_TABLE,
    listenHost: input.listenHost,
    seatPort: input.seatPort,
    ports: { first, last },
    interfaces: `${prefix}*`,
  };
}

/** The table as an `nft -f` file: deletes and recreates its own table only. */
export function renderSandboxNft(fw: SandboxFirewall): string {
  const from = `iifname "${fw.interfaces}" ip daddr ${fw.listenHost}`;
  return [
    `table inet ${fw.table}`,
    `delete table inet ${fw.table}`,
    `table inet ${fw.table} {`,
    '  chain sandbox_in {',
    '    type filter hook prerouting priority -150; policy accept;',
    `    ${from} ct state established,related accept  # replies, as to the host's own connections to a microVM`,
    `    ${from} tcp dport ${fw.seatPort} drop  # the seat listener`,
    `    ${from} tcp dport ${fw.ports.first}-${fw.ports.last} accept  # the runs' proxies`,
    `    ${from} drop  # everything else on that address: E2B's control plane, the service, any protocol`,
    '  }',
    '}',
    '',
  ].join('\n');
}

// ---- who may reach a microVM, and E2B itself ----

export const SANDBOX_GUARD_TABLE = 'asf_sandbox_guard';

/**
 * The TCP ports E2B Embed 0.32.0 opens on every address of its host (fixed in its compose file):
 * its API, dashboard, proxies and, on 5008, a control API without a login that starts and kills
 * microVMs.
 */
export const E2B_HOST_PORTS = [3000, 3001, 3002, 3003, 5007, 5008, 5009, 5010, 5016, 5017, 5018, 5109] as const;

export interface SandboxGuardInput {
  /** As in `SandboxFirewallInput`. Default `e2b-`. */
  interfacePrefix?: string;
}

/**
 * E2B leaves the way into a microVM open: its envd port answers any user of the host, any container
 * on a bridge and, since E2B lets the default interface forward to it, other machines. Its own
 * ports answer the same callers. This table leaves what E2B and the service need:
 * - into a microVM: connections of root on this host (E2B's orchestrator), and replies;
 * - to E2B's ports: this host only (the service uses 127.0.0.1);
 * - IPv6 from or to a microVM: nothing. E2B gives its microVMs none.
 * Root on this host is not held back, and any user of this host still reaches E2B's ports.
 */
export interface SandboxGuard {
  table: string;
  interfaces: string;
}

/** The rule set around the microVMs. Pure. */
export function sandboxGuard(input: SandboxGuardInput = {}): SandboxGuard {
  const prefix = input.interfacePrefix ?? 'e2b-';
  if (!PREFIX_RE.test(prefix)) throw new HostFirewallRefused(['interfacePrefix']);
  return { table: SANDBOX_GUARD_TABLE, interfaces: `${prefix}*` };
}

/** The table as an `nft -f` file: deletes and recreates its own table only. */
export function renderSandboxGuardNft(fw: SandboxGuard): string {
  const to = `oifname "${fw.interfaces}"`;
  return [
    `table inet ${fw.table}`,
    `delete table inet ${fw.table}`,
    `table inet ${fw.table} {`,
    '  chain guard_in {',
    // Before address translation, as in `asf_sandbox_in`: after it a microVM's own TCP is for a port of E2B's.
    '    type filter hook prerouting priority -150; policy accept;',
    `    iifname "${fw.interfaces}" meta nfproto ipv6 drop  # a microVM has no IPv6`,
    `    iifname != "lo" fib daddr type local tcp dport { ${E2B_HOST_PORTS.join(', ')} } drop  # E2B, from this host only`,
    '  }',
    '  chain guard_forward {',
    '    type filter hook forward priority filter; policy accept;',
    `    ${to} meta nfproto ipv6 drop`,
    `    ${to} ct state established,related accept  # replies to the microVM`,
    `    ${to} drop  # containers on a bridge, other machines, other microVMs`,
    '  }',
    '  chain guard_out {',
    '    type filter hook output priority filter; policy accept;',
    `    ${to} meta nfproto ipv6 drop`,
    `    ${to} ct state established,related accept`,
    `    ${to} meta skuid != 0 reject with icmpx type admin-prohibited  # only root (E2B's orchestrator) opens connections`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/** The ports the kernel hands out (`net.ipv4.ip_local_port_range`), as `EnvoyRunner` gets them. */
export function parsePortRange(text: string): { first: number; last: number } {
  const m = /^\s*(\d{1,5})\s+(\d{1,5})\s*$/.exec(text);
  if (!m) throw new HostFirewallRefused(['ip_local_port_range']);
  return { first: Number(m[1]), last: Number(m[2]) };
}

/** The IPv4 `nameserver` lines of a resolv.conf (what Envoy's resolver reads). */
export function resolversFromResolvConf(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*nameserver\s+(\S+)\s*$/.exec(line);
    if (m?.[1] && isIP(m[1]) === 4 && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

export type GuardResult = { ok: true } | { ok: false; reason: string };

// ---- the installed table against the generated one (review m4) ----

const toInt = (a: string): number => a.split('.').reduce((n, o) => n * 256 + Number(o), 0);

/** CIDRs as merged integer intervals `a-b`, sorted: equal sets of addresses compare equal. */
function mergedRanges(cidrs: readonly { addr: string; len: number }[]): string {
  const iv = cidrs
    .map(({ addr, len }) => {
      const size = 2 ** (32 - len);
      const start = Math.floor(toInt(addr) / size) * size;
      return [start, start + size - 1] as [number, number];
    })
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of iv) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out.map(([a, b]) => `${a}-${b}`).join(',');
}

function cidrOf(c: string): { addr: string; len: number } {
  const [addr = '', len = '32'] = c.split('/');
  return { addr, len: Number(len) };
}

/** One generated rule as a signature (`ruleSignature` of the listed rule must equal it). */
function expectedSignature(uid: number, r: HostFirewallRule): string {
  const m = r.match;
  let body: string;
  if ('ctState' in m) body = `ct=${m.ctState.split(',').sort().join(',')}`;
  else if ('dport' in m) body = `daddr=${m.daddr} ${m.proto}.dport=${m.dport}`;
  else if ('daddrLocal' in m) body = 'fib.daddr.type=local';
  else if ('daddrIn' in m) body = `daddr-in=${mergedRanges(m.daddrIn.map(cidrOf))}`;
  else body = 'nfproto=ipv6';
  return `uid=${uid} ${body} ${r.verdict}`;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One listed rule (`nft -j`'s `expr`) as a signature; anything not generated reads `?`. */
function ruleSignature(expr: unknown): string {
  if (!Array.isArray(expr)) return '?';
  const parts: string[] = [];
  for (const e of expr) {
    if (!isObj(e)) return '?';
    if ('counter' in e) continue;
    if ('accept' in e) parts.push('accept');
    else if ('reject' in e) parts.push('reject');
    else if ('drop' in e) parts.push('drop');
    else if (isObj(e.match)) parts.push(matchSignature(e.match));
    else parts.push('?');
  }
  return parts.join(' ');
}

function matchSignature(m: Obj): string {
  const { left, right, op } = m;
  if (!isObj(left)) return '?';
  const meta = isObj(left.meta) ? left.meta.key : undefined;
  if (meta === 'skuid' && op === '==' && typeof right === 'number') return `uid=${right}`;
  if (meta === 'skuid' && op === '!=' && typeof right === 'number') return `uid!=${right}`;
  if (meta === 'iifname' && op === '==' && typeof right === 'string') return `iif=${right}`;
  if (meta === 'iifname' && op === '!=' && typeof right === 'string') return `iif!=${right}`;
  if (meta === 'oifname' && op === '==' && typeof right === 'string') return `oif=${right}`;
  if (meta === 'nfproto' && op === '==' && right === 'ipv6') return 'nfproto=ipv6';
  if (isObj(left.ct) && left.ct.key === 'state') {
    const states = Array.isArray(right) ? right : [right];
    return `ct=${states.map(String).sort().join(',')}`;
  }
  if (isObj(left.fib) && left.fib.result === 'type' && op === '==' && right === 'local') {
    const flags = left.fib.flags;
    return Array.isArray(flags) && flags.length === 1 && flags[0] === 'daddr' ? 'fib.daddr.type=local' : '?';
  }
  if (isObj(left.payload)) {
    const { protocol, field } = left.payload;
    if (protocol === 'ip' && field === 'daddr' && op === '==') {
      if (typeof right === 'string') return `daddr=${right}`;
      const elems = isObj(right) && Array.isArray(right.set) ? right.set : [right];
      const cidrs: { addr: string; len: number }[] = [];
      for (const el of elems) {
        if (typeof el === 'string' && isIP(el) === 4) cidrs.push({ addr: el, len: 32 });
        else if (
          isObj(el) &&
          isObj(el.prefix) &&
          typeof el.prefix.addr === 'string' &&
          typeof el.prefix.len === 'number'
        )
          cidrs.push({ addr: el.prefix.addr, len: el.prefix.len });
        else return '?';
      }
      return `daddr-in=${mergedRanges(cidrs)}`;
    }
    if ((protocol === 'udp' || protocol === 'tcp') && field === 'dport' && op === '==' && typeof right === 'number')
      return `${protocol}.dport=${right}`;
    if (protocol === 'tcp' && field === 'dport' && op === '==' && isObj(right) && Array.isArray(right.range))
      return `tcp.dport=${right.range.join('-')}`;
    if (protocol === 'tcp' && field === 'dport' && op === '==' && isObj(right) && Array.isArray(right.set))
      return right.set.every((p) => typeof p === 'number') ? `tcp.dport-in=${[...right.set].sort().join(',')}` : '?';
  }
  return '?';
}

/**
 * Review m4: the table as `nft -j list table inet <table>` lists it, against the generated rule
 * set. Problems (empty: they match). Rules are compared in order, by what they match: nft may
 * print a set's ranges merged (224.0.0.0/4 and 240.0.0.0/4 as 224.0.0.0/3), and counters are
 * ignored. A stale table (old resolvers, a range missing) or an extra accept is a problem.
 */
export function nftTableProblems(listing: unknown, expected: HostFirewall): string[] {
  return tableProblems(listing, {
    table: expected.table,
    chains: [
      {
        chain: 'envoy_out',
        hook: 'output',
        prio: 0,
        rules: expected.rules.map((r) => expectedSignature(expected.uid, r)),
      },
    ],
  });
}

/** The same check for the microVMs' table. */
export function sandboxTableProblems(listing: unknown, fw: SandboxFirewall): string[] {
  const from = `iif=${fw.interfaces} daddr=${fw.listenHost}`;
  return tableProblems(listing, {
    table: fw.table,
    chains: [
      {
        chain: 'sandbox_in',
        hook: 'prerouting',
        prio: -150,
        rules: [
          `${from} ct=established,related accept`,
          `${from} tcp.dport=${fw.seatPort} drop`,
          `${from} tcp.dport=${fw.ports.first}-${fw.ports.last} accept`,
          `${from} drop`,
        ],
      },
    ],
  });
}

/** The same check for the table around the microVMs. */
export function sandboxGuardTableProblems(listing: unknown, fw: SandboxGuard): string[] {
  const to = `oif=${fw.interfaces}`;
  const replies = `${to} ct=established,related accept`;
  return tableProblems(listing, {
    table: fw.table,
    chains: [
      {
        chain: 'guard_in',
        hook: 'prerouting',
        prio: -150,
        rules: [
          `iif=${fw.interfaces} nfproto=ipv6 drop`,
          `iif!=lo fib.daddr.type=local tcp.dport-in=${[...E2B_HOST_PORTS].sort().join(',')} drop`,
        ],
      },
      { chain: 'guard_forward', hook: 'forward', prio: 0, rules: [`${to} nfproto=ipv6 drop`, replies, `${to} drop`] },
      {
        chain: 'guard_out',
        hook: 'output',
        prio: 0,
        rules: [`${to} nfproto=ipv6 drop`, replies, `${to} uid!=0 reject`],
      },
    ],
  });
}

interface ExpectedChain {
  chain: string;
  hook: string;
  prio: number;
  rules: string[];
}

function tableProblems(listing: unknown, expected: { table: string; chains: ExpectedChain[] }): string[] {
  const items = isObj(listing) && Array.isArray(listing.nftables) ? listing.nftables : null;
  if (!items) return ['the listing is not nft JSON'];
  const chains = items.filter(
    (i): i is { chain: Obj } => isObj(i) && isObj(i.chain) && i.chain.table === expected.table,
  );
  const problems: string[] = [];
  // The generated tables have no flags. `dormant` keeps every rule in the listing and applies none;
  // that the key is there is enough, since nft 1.0.6 prints the table's name as its value.
  if (items.some((i) => isObj(i) && isObj(i.table) && i.table.name === expected.table && 'flags' in i.table))
    problems.push(`table ${expected.table} has flags: a dormant table applies no rule`);
  if (chains.length > expected.chains.length) problems.push('the table has other chains');
  for (const { chain: name, hook, prio, rules: want } of expected.chains) {
    const chain = chains.find((c) => c.chain.name === name);
    if (!chain) {
      problems.push(`no chain ${name} in table ${expected.table}`);
      continue;
    }
    if (chain.chain.hook !== hook || chain.chain.type !== 'filter') problems.push(`${name} is not an ${hook} filter`);
    if (chain.chain.prio !== undefined && chain.chain.prio !== prio) problems.push(`${name} runs at another priority`);
    const live = items
      .filter((i): i is { rule: Obj } => isObj(i) && isObj(i.rule) && i.rule.table === expected.table)
      .filter((i) => i.rule.chain === name)
      .map((i) => ruleSignature(i.rule.expr));
    if (live.length !== want.length) problems.push(`${live.length} rules listed, ${want.length} generated`);
    for (let i = 0; i < Math.max(live.length, want.length); i += 1) {
      if (live[i] !== want[i]) {
        problems.push(`rule ${i + 1} of ${name} differs from the generated set (re-install the table)`);
        break;
      }
    }
  }
  return problems;
}

/**
 * Review m4, for `scripts/envoy-firewall.sh check` (as root, where `nft` can list rules): the
 * installed table must be exactly the generated one for this uid and these resolvers.
 */
export async function checkHostFirewallTable(
  input: HostFirewallInput,
  o: { nft?: string; timeoutMs?: number } = {},
): Promise<GuardResult> {
  const expected = hostFirewall(input);
  return checkTable(expected.table, (listing) => nftTableProblems(listing, expected), o);
}

/** The same for the microVMs' table. */
export function checkSandboxFirewallTable(
  input: SandboxFirewallInput,
  o: { nft?: string; timeoutMs?: number } = {},
): Promise<GuardResult> {
  const expected = sandboxFirewall(input);
  return checkTable(expected.table, (listing) => sandboxTableProblems(listing, expected), o);
}

/** The same for the table around the microVMs. */
export function checkSandboxGuardTable(
  input: SandboxGuardInput = {},
  o: { nft?: string; timeoutMs?: number } = {},
): Promise<GuardResult> {
  const expected = sandboxGuard(input);
  return checkTable(expected.table, (listing) => sandboxGuardTableProblems(listing, expected), o);
}

async function checkTable(
  table: string,
  problemsOf: (listing: unknown) => string[],
  o: { nft?: string; timeoutMs?: number },
): Promise<GuardResult> {
  const out = await new Promise<{ code: number | null; text: string }>((resolve) => {
    const child = spawn(o.nft ?? 'nft', ['-j', 'list', 'table', 'inet', table], {
      env: { PATH: process.env.PATH ?? '/usr/sbin:/usr/bin:/sbin:/bin' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let text = '';
    child.stdout.on('data', (d: Buffer) => {
      if (text.length < 4 * 1024 * 1024) text += d.toString('utf8');
    });
    const t = setTimeout(() => child.kill('SIGKILL'), o.timeoutMs ?? 10_000);
    child.once('error', () => {
      clearTimeout(t);
      resolve({ code: null, text: '' });
    });
    child.once('close', (code) => {
      clearTimeout(t);
      resolve({ code, text });
    });
  });
  if (out.code !== 0) return { ok: false, reason: `nft cannot list table inet ${table}` };
  let listing: unknown;
  try {
    listing = JSON.parse(out.text);
  } catch {
    return { ok: false, reason: 'nft printed no JSON' };
  }
  const problems = problemsOf(listing);
  return problems.length === 0 ? { ok: true } : { ok: false, reason: problems.join('; ') };
}

/**
 * Checks, as the Envoy user, that the firewall is in place: a TCP connection from that uid to a
 * listener this process opens on 127.0.0.1 must fail. Needs the right to start a process as
 * another user (root). A connection that gets through, or a probe that cannot run, is not ok.
 */
export async function probeHostFirewall(runAs: { uid: number; gid: number }, timeoutMs = 5000): Promise<GuardResult> {
  let reached = false;
  const server = net.createServer((s) => {
    reached = true;
    s.destroy();
  });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address() as AddressInfo;
  const script = `const s=require('net').connect(${port},'127.0.0.1');s.on('connect',()=>{process.stdout.write('open');process.exit(0)});s.on('error',e=>{process.stdout.write(String(e.code));process.exit(0)});setTimeout(()=>{process.stdout.write('timeout');process.exit(0)},${Math.max(500, timeoutMs - 500)})`;
  try {
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', script], {
        uid: runAs.uid,
        gid: runAs.gid,
        env: {},
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let text = '';
      child.stdout.on('data', (d: Buffer) => {
        text += d.toString();
      });
      const t = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
      child.once('close', () => {
        clearTimeout(t);
        resolve(text.slice(0, 64));
      });
    });
    if (reached || out === 'open') return { ok: false, reason: 'the Envoy user reached a loopback listener' };
    if (out === 'ECONNREFUSED' || out === 'EHOSTUNREACH' || out === 'EACCES' || out === 'EPERM' || out === 'timeout')
      return { ok: true };
    return { ok: false, reason: `unexpected probe result ${JSON.stringify(out)}` };
  } catch (e) {
    return {
      ok: false,
      reason: `probe could not run as uid ${runAs.uid}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`,
    };
  } finally {
    server.close();
  }
}
