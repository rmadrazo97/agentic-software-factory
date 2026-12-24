import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HostFirewallRefused,
  hostFirewall,
  NON_PUBLIC_V4,
  nftTableProblems,
  parsePortRange,
  probeHostFirewall,
  renderNft,
  renderSandboxGuardNft,
  renderSandboxNft,
  resolversFromResolvConf,
  sandboxFirewall,
  sandboxGuard,
  sandboxGuardTableProblems,
  sandboxTableProblems,
} from './host-firewall.js';
import { isPublicIPv4 } from './hosts.js';
import { seededRandom } from './testing/random-plan.js';

const toInt = (a: string) => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
const toIp = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
function inRanges(ip: string): boolean {
  const n = toInt(ip);
  return NON_PUBLIC_V4.some((c) => {
    const [base, bits] = c.split('/');
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
    return (n & mask) >>> 0 === (toInt(base ?? '') & mask) >>> 0;
  });
}

describe('hostFirewall (the rule set as data)', () => {
  it('its ranges are exactly what isPublicIPv4 refuses: edges of every range and 20000 random addresses', () => {
    for (const c of NON_PUBLIC_V4) {
      const [base, bits] = c.split('/');
      const first = toInt(base ?? '');
      const last = (first + 2 ** (32 - Number(bits)) - 1) >>> 0;
      for (const n of [first, last, first - 1, last + 1].filter((x) => x >= 0 && x <= 0xffffffff)) {
        expect(inRanges(toIp(n)), toIp(n)).toBe(!isPublicIPv4(toIp(n)));
      }
    }
    const rnd = seededRandom(6);
    for (let i = 0; i < 20000; i += 1) {
      const ip = toIp(Math.floor(rnd() * 2 ** 32) >>> 0);
      expect(inRanges(ip), ip).toBe(!isPublicIPv4(ip));
    }
    expect(inRanges('169.254.169.254')).toBe(true);
  });

  it('orders the rules: replies, resolvers, test allows, then host-local, non-public and IPv6 rejects', () => {
    const fw = hostFirewall({
      uid: 990,
      resolvers: ['10.0.0.2', '10.0.0.2'],
      allow: [{ address: '127.0.0.2', port: 443 }],
    });
    expect(fw.rules.map((r) => [r.verdict, Object.keys(r.match).join('+')])).toEqual([
      ['accept', 'ctState'],
      ['accept', 'daddr+proto+dport'],
      ['accept', 'daddr+proto+dport'],
      ['accept', 'daddr+proto+dport'],
      ['reject', 'daddrLocal'],
      ['reject', 'daddrIn'],
      ['reject', 'ipv6'],
    ]);
    const nft = renderNft(fw);
    expect(nft).toContain('type filter hook output priority filter; policy accept;');
    expect(nft).toContain('meta skuid 990 ip daddr 10.0.0.2 udp dport 53 accept');
    expect(nft).toContain('meta skuid 990 ip daddr 10.0.0.2 tcp dport 53 accept');
    expect(nft).toContain('meta skuid 990 ip daddr 127.0.0.2 tcp dport 443 accept');
    expect(nft).toContain(`ip daddr { ${NON_PUBLIC_V4.join(', ')} } reject`);
    // Every rule is scoped to the Envoy user; nothing else on the host is touched.
    const ruleLines = nft.split('\n').filter((l) => /accept|reject/.test(l) && !l.includes('policy'));
    expect(ruleLines).toHaveLength(7);
    for (const l of ruleLines) expect(l.trim().startsWith('meta skuid 990 ')).toBe(true);
    // A deployment's rule set has no test allow.
    expect(renderNft(hostFirewall({ uid: 990, resolvers: [] }))).not.toContain('test upstream');
  });

  it('refuses root, a bad table name, a non-IPv4 resolver or allow entry', () => {
    for (const bad of [
      { uid: 0, resolvers: [] },
      { uid: -1, resolvers: [] },
      { uid: 990, resolvers: [], table: 'x; flush ruleset' },
      { uid: 990, resolvers: ['::1'] },
      { uid: 990, resolvers: ['dns.example'] },
      { uid: 990, resolvers: [], allow: [{ address: '127.0.0.2', port: 0 }] },
    ]) {
      expect(() => hostFirewall(bad), JSON.stringify(bad)).toThrow(HostFirewallRefused);
    }
  });

  it('reads IPv4 nameservers from resolv.conf', () => {
    expect(
      resolversFromResolvConf(
        '# x\nnameserver 127.0.0.53\nnameserver ::1\nnameserver 8.8.8.8 \nsearch a\nnameserver 127.0.0.53\n',
      ),
    ).toEqual(['127.0.0.53', '8.8.8.8']);
  });
});

function tool(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const canNetns =
  process.getuid?.() === 0 &&
  tool('nft', ['--version']) &&
  tool('unshare', ['--version']) &&
  tool('python3', ['--version']) &&
  tool('unshare', ['-n', 'true']);

// Brings `lo` up in a fresh network namespace without iproute2.
const LO_UP =
  'import fcntl,socket,struct\ns=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)\nf=struct.unpack("16sh",fcntl.ioctl(s,0x8913,struct.pack("16sh",b"lo",0)))[1]\nfcntl.ioctl(s,0x8914,struct.pack("16sh",b"lo",f|1))';

describe.skipIf(!canNetns)('hostFirewall in the kernel (a throwaway network namespace; root, nft)', () => {
  it('the Envoy uid cannot reach loopback except an allowed test upstream; other users can; the probe sees it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asf-fw-'));
    try {
      const rules = join(dir, 'rules.nft');
      await writeFile(
        rules,
        renderNft(hostFirewall({ uid: 65534, resolvers: [], allow: [{ address: '127.0.0.2', port: 18099 }] })),
      );
      const driver = join(dir, 'driver.ts');
      const fwModule = fileURLToPath(new URL('./host-firewall.ts', import.meta.url));
      await writeFile(
        driver,
        `import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { probeHostFirewall } from ${JSON.stringify(fwModule)};
const servers = [18099, 18100].map((p) => net.createServer((s) => s.end('hi')).listen(p, '0.0.0.0'));
await new Promise((r) => setTimeout(r, 200));
const as = (uid, host, port) => {
  const script = "const s=require('net').connect(" + port + ",'" + host + "');s.on('connect',()=>{process.stdout.write('open');process.exit()});s.on('error',e=>{process.stdout.write(e.code);process.exit()})";
  const o = spawnSync(process.execPath, ['-e', script], uid === 0 ? {} : { uid, gid: uid, env: {} });
  return String(o.stdout);
};
const out = {
  envoyLoopback: as(65534, '127.0.0.1', 18099),
  envoyAllowed: as(65534, '127.0.0.2', 18099),
  envoyAllowedOtherPort: as(65534, '127.0.0.2', 18100),
  rootLoopback: as(0, '127.0.0.1', 18099),
  probeWith: await probeHostFirewall({ uid: 65534, gid: 65534 }),
};
spawnSync('nft', ['flush', 'ruleset']);
out.envoyLoopbackWithout = as(65534, '127.0.0.1', 18099);
out.probeWithout = await probeHostFirewall({ uid: 65534, gid: 65534 });
for (const s of servers) s.close();
process.stdout.write(JSON.stringify(out));
`,
      );
      const r = spawnSync(
        'unshare',
        [
          '-n',
          'sh',
          '-c',
          `python3 -c '${LO_UP}' && nft -f "$1" && exec "$2" --experimental-transform-types --no-warnings "$3"`,
          'sh',
          rules,
          process.execPath,
          driver,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      expect(r.status, r.stderr).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.envoyLoopback).not.toBe('open');
      expect(out.envoyAllowed).toBe('open');
      expect(out.envoyAllowedOtherPort).not.toBe('open');
      expect(out.rootLoopback).toBe('open');
      expect(out.probeWith).toEqual({ ok: true });
      expect(out.envoyLoopbackWithout).toBe('open');
      expect(out.probeWithout).toMatchObject({ ok: false });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 90_000);
});

describe('probeHostFirewall', () => {
  // As root the probe can always switch user: the namespace test covers both verdicts there.
  it.skipIf(process.getuid?.() === 0)('is not ok when the probe cannot run as the user', async () => {
    expect(await probeHostFirewall({ uid: 65534, gid: 65534 })).toMatchObject({ ok: false });
  });
});

// ---- review m4: the installed table against the generated one ----

/** The table as `nft -j list table inet …` prints it (nft 1.0.9's shape; 224/4 and 240/4 merged). */
function listing(uid: number, resolvers: string[], o: { dropRange?: string; extraAccept?: boolean } = {}) {
  const rule = (expr: unknown[]) => ({ rule: { family: 'inet', table: 'asf_envoy_egress', chain: 'envoy_out', expr } });
  const who = { match: { op: '==', left: { meta: { key: 'skuid' } }, right: uid } };
  const reject = { reject: { type: 'icmpx', expr: 'admin-prohibited' } };
  const ranges = NON_PUBLIC_V4.filter((c) => c !== o.dropRange && c !== '224.0.0.0/4' && c !== '240.0.0.0/4').map(
    (c) => ({ prefix: { addr: c.split('/')[0], len: Number(c.split('/')[1]) } }),
  );
  ranges.push({ prefix: { addr: '224.0.0.0', len: 3 } });
  const rules = [
    rule([
      who,
      { match: { op: 'in', left: { ct: { key: 'state' } }, right: ['established', 'related'] } },
      { accept: null },
    ]),
    ...resolvers.flatMap((r) =>
      ['udp', 'tcp'].map((proto) =>
        rule([
          who,
          { match: { op: '==', left: { payload: { protocol: 'ip', field: 'daddr' } }, right: r } },
          { match: { op: '==', left: { payload: { protocol: proto, field: 'dport' } }, right: 53 } },
          { counter: { packets: 3, bytes: 180 } },
          { accept: null },
        ]),
      ),
    ),
    ...(o.extraAccept ? [rule([who, { accept: null }])] : []),
    rule([who, { match: { op: '==', left: { fib: { result: 'type', flags: ['daddr'] } }, right: 'local' } }, reject]),
    rule([
      who,
      { match: { op: '==', left: { payload: { protocol: 'ip', field: 'daddr' } }, right: { set: ranges } } },
      reject,
    ]),
    rule([who, { match: { op: '==', left: { meta: { key: 'nfproto' } }, right: 'ipv6' } }, reject]),
  ];
  return {
    nftables: [
      { metainfo: { version: '1.0.9', json_schema_version: 1 } },
      { table: { family: 'inet', name: 'asf_envoy_egress', handle: 2 } },
      {
        chain: {
          family: 'inet',
          table: 'asf_envoy_egress',
          name: 'envoy_out',
          type: 'filter',
          hook: 'output',
          prio: 0,
          policy: 'accept',
        },
      },
      ...rules,
    ],
  };
}

describe('nftTableProblems (review m4: a stale or partial table fails the check)', () => {
  const fw = hostFirewall({ uid: 990, resolvers: ['1.1.1.1'] });

  it('the generated table, as nft lists it (merged ranges, counters), matches', () => {
    expect(nftTableProblems(listing(990, ['1.1.1.1']), fw)).toEqual([]);
  });

  it('a missing private range, an extra accept, old resolvers, another uid or no table: problems', () => {
    expect(nftTableProblems(listing(990, ['1.1.1.1'], { dropRange: '10.0.0.0/8' }), fw)).not.toEqual([]);
    expect(nftTableProblems(listing(990, ['1.1.1.1'], { extraAccept: true }), fw)).not.toEqual([]);
    expect(nftTableProblems(listing(990, ['9.9.9.9']), fw)).not.toEqual([]);
    expect(nftTableProblems(listing(991, ['1.1.1.1']), fw)).not.toEqual([]);
    expect(nftTableProblems({ nftables: [] }, fw)).toEqual(['no chain envoy_out in table asf_envoy_egress']);
    expect(nftTableProblems('not json', fw)).toEqual(['the listing is not nft JSON']);
  });

  it('a table with any flag: a dormant one lists every rule and applies none', () => {
    const whole = listing(990, ['1.1.1.1']) as { nftables: unknown[] };
    const table = (extra: object) => ({
      nftables: [{ table: { family: 'inet', name: 'asf_envoy_egress', handle: 1, ...extra } }, ...whole.nftables],
    });
    expect(nftTableProblems(table({}), fw)).toEqual([]);
    // nft 1.0.6 prints the table's own name there.
    for (const flags of [['dormant'], 'dormant', 'asf_envoy_egress', null])
      expect(nftTableProblems(table({ flags }), fw), JSON.stringify(flags)).toHaveLength(1);
  });
});

describe('scripts/envoy-firewall.sh', () => {
  it('install and check stop when the rules cannot be made, before nft runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asf-fw-'));
    try {
      const ran = join(dir, 'ran');
      await writeFile(join(dir, 'id'), '#!/bin/sh\necho 0\n', { mode: 0o755 });
      await writeFile(join(dir, 'nft'), `#!/bin/sh\necho x >>'${ran}'\n`, { mode: 0o755 });
      await writeFile(join(dir, 'resolv.conf'), 'nameserver 192.0.2.53\n');
      const script = fileURLToPath(new URL('../../../scripts/envoy-firewall.sh', import.meta.url));
      for (const cmd of ['install', 'check']) {
        const r = spawnSync('bash', [script, cmd, '--uid', '4999999999', '--resolv-conf', join(dir, 'resolv.conf')], {
          env: { PATH: `${dir}:${process.env.PATH}` },
          encoding: 'utf8',
          timeout: 30_000,
        });
        expect(r.stderr, cmd).toContain('HostFirewallRefused');
        expect(r.status, cmd).not.toBe(0);
        expect(r.stdout, cmd).toBe('');
        expect(existsSync(ran), cmd).toBe(false);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!canNetns)('checkHostFirewallTable in the kernel (a throwaway network namespace; root, nft)', () => {
  it('the installed generated table passes; with one rule deleted it fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asf-fwt-'));
    try {
      const rules = join(dir, 'rules.nft');
      await writeFile(rules, renderNft(hostFirewall({ uid: 65534, resolvers: ['192.0.2.53'] })));
      const driver = join(dir, 'driver.ts');
      const fwModule = fileURLToPath(new URL('./host-firewall.ts', import.meta.url));
      await writeFile(
        driver,
        `import { spawnSync } from 'node:child_process';
import { checkHostFirewallTable } from ${JSON.stringify(fwModule)};
const input = { uid: 65534, resolvers: ['192.0.2.53'] };
const whole = await checkHostFirewallTable(input);
const otherResolvers = await checkHostFirewallTable({ uid: 65534, resolvers: ['192.0.2.54'] });
const listed = JSON.parse(spawnSync('nft', ['-j', '-a', 'list', 'table', 'inet', 'asf_envoy_egress'], { encoding: 'utf8' }).stdout);
const last = listed.nftables.filter((i) => i.rule).at(-2).rule.handle;
spawnSync('nft', ['delete', 'rule', 'inet', 'asf_envoy_egress', 'envoy_out', 'handle', String(last)]);
const partial = await checkHostFirewallTable(input);
spawnSync('nft', ['add', 'table', 'inet', 'asf_envoy_egress', '{ flags dormant; }']);
const dormant = await checkHostFirewallTable(input);
spawnSync('nft', ['delete', 'table', 'inet', 'asf_envoy_egress']);
const none = await checkHostFirewallTable(input);
process.stdout.write(JSON.stringify({ whole, otherResolvers, partial, dormant, none }));
`,
      );
      const r = spawnSync(
        'unshare',
        [
          '-n',
          'sh',
          '-c',
          `nft -f "$1" && exec "$2" --experimental-transform-types --no-warnings "$3"`,
          'sh',
          rules,
          process.execPath,
          driver,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      expect(r.status, r.stderr).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.whole).toEqual({ ok: true });
      expect(out.otherResolvers).toMatchObject({ ok: false });
      expect(out.partial).toMatchObject({ ok: false });
      expect(out.partial.reason).not.toContain('flags');
      expect(out.dormant.reason).toContain('has flags');
      expect(out.none).toMatchObject({ ok: false });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('sandboxFirewall (what a microVM may reach on listenHost)', () => {
  const input = { listenHost: '10.0.0.1', seatPort: 7470, ports: { first: 32768, last: 60999 } };
  const fw = sandboxFirewall(input);

  it('from a microVM interface: replies, never the seat port, the proxies’ ports, then nothing', () => {
    const rules = renderSandboxNft(fw)
      .split('\n')
      .filter((l) => l.includes('iifname'))
      .map((l) => l.trim().replace(/ {2}#.*$/, ''));
    const from = 'iifname "e2b-*" ip daddr 10.0.0.1';
    expect(rules).toEqual([
      `${from} ct state established,related accept`,
      `${from} tcp dport 7470 drop`,
      `${from} tcp dport 32768-60999 accept`,
      `${from} drop`,
    ]);
  });

  it('refuses what would match nothing or too much', () => {
    for (const bad of [
      { listenHost: '::1' },
      { seatPort: 0 },
      { ports: { first: 1, last: 60999 } },
      { ports: { first: 60999, last: 32768 } },
      { interfacePrefix: '' },
      { interfacePrefix: '"; accept' },
    ])
      expect(() => sandboxFirewall({ ...input, ...bad }), JSON.stringify(bad)).toThrow(HostFirewallRefused);
    expect(parsePortRange('32768\t60999\n')).toEqual(input.ports);
    expect(() => parsePortRange('')).toThrow(HostFirewallRefused);
  });

  const listed = (o: { iif?: string; seat?: number; prio?: number; skipLast?: boolean } = {}) => {
    const m = (left: unknown, right: unknown, op = '==') => ({ match: { op, left, right } });
    const from = [
      m({ meta: { key: 'iifname' } }, o.iif ?? 'e2b-*'),
      m({ payload: { protocol: 'ip', field: 'daddr' } }, '10.0.0.1'),
    ];
    const dport = { payload: { protocol: 'tcp', field: 'dport' } };
    const rules = [
      [...from, m({ ct: { key: 'state' } }, ['established', 'related'], 'in'), { accept: null }],
      [...from, m(dport, o.seat ?? 7470), { drop: null }],
      [...from, m(dport, { range: [32768, 60999] }), { accept: null }],
      ...(o.skipLast ? [] : [[...from, { counter: { packets: 1, bytes: 60 } }, { drop: null }]]),
    ];
    const at = { family: 'inet', table: 'asf_sandbox_in' };
    const chain = { ...at, name: 'sandbox_in', type: 'filter', hook: 'prerouting', prio: o.prio ?? -150 };
    return { nftables: [{ chain }, ...rules.map((expr) => ({ rule: { ...at, chain: 'sandbox_in', expr } }))] };
  };

  it('the check: the generated table matches; another prefix, port or priority, or no last drop, does not', () => {
    expect(sandboxTableProblems(listed(), fw)).toEqual([]);
    for (const o of [{ iif: 'veth-*' }, { seat: 7471 }, { prio: 0 }, { skipLast: true }])
      expect(sandboxTableProblems(listed(o), fw), JSON.stringify(o)).not.toEqual([]);
  });

  it.skipIf(!canNetns)('in the kernel (root, nft): installs, and nft lists it back as the check expects', () => {
    // `cat |`: Node's stdin is a socket, which nft does not read.
    const r = spawnSync('unshare', ['-n', 'sh', '-c', 'cat | nft -f - && nft -j list table inet asf_sandbox_in'], {
      input: renderSandboxNft(fw),
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(sandboxTableProblems(JSON.parse(r.stdout), fw)).toEqual([]);
  });
});

describe('sandboxGuard (who reaches a microVM, and E2B)', () => {
  const fw = sandboxGuard();
  const ports = [3000, 3001, 3002, 3003, 5007, 5008, 5009, 5010, 5016, 5017, 5018, 5109];

  it('into a microVM: replies and root of this host; to E2B: this host; IPv6: nothing', () => {
    const rules = renderSandboxGuardNft(fw)
      .split('\n')
      .filter((l) => /^ {4}[io]ifname/.test(l))
      .map((l) => l.trim().replace(/ {2}#.*$/, ''));
    const to = 'oifname "e2b-*"';
    expect(rules).toEqual([
      'iifname "e2b-*" meta nfproto ipv6 drop',
      `iifname != "lo" fib daddr type local tcp dport { ${ports.join(', ')} } drop`,
      `${to} meta nfproto ipv6 drop`,
      `${to} ct state established,related accept`,
      `${to} drop`,
      `${to} meta nfproto ipv6 drop`,
      `${to} ct state established,related accept`,
      `${to} meta skuid != 0 reject with icmpx type admin-prohibited`,
    ]);
  });

  it('refuses a prefix that would match nothing or too much', () => {
    for (const interfacePrefix of ['', '*', '"; accept'])
      expect(() => sandboxGuard({ interfacePrefix }), interfacePrefix).toThrow(HostFirewallRefused);
    expect(renderSandboxGuardNft(sandboxGuard({ interfacePrefix: 'vm-' }))).toContain('oifname "vm-*" drop');
  });

  const listed = (o: { to?: string; uid?: number; ports?: number[]; not?: string; noForward?: boolean } = {}) => {
    const m = (left: unknown, right: unknown, op = '==') => ({ match: { op, left, right } });
    const to = m({ meta: { key: 'oifname' } }, o.to ?? 'e2b-*');
    const v6 = m({ meta: { key: 'nfproto' } }, 'ipv6');
    const replies = m({ ct: { key: 'state' } }, ['established', 'related'], 'in');
    const local = m({ fib: { result: 'type', flags: ['daddr'] } }, 'local');
    const dport = m({ payload: { protocol: 'tcp', field: 'dport' } }, { set: o.ports ?? ports });
    const at = { family: 'inet', table: 'asf_sandbox_guard' };
    const chain = (name: string, hook: string, prio: number, rules: unknown[][]) => [
      { chain: { ...at, name, type: 'filter', hook, prio } },
      ...rules.map((expr) => ({ rule: { ...at, chain: name, expr } })),
    ];
    return {
      nftables: [
        ...chain('guard_in', 'prerouting', -150, [
          [m({ meta: { key: 'iifname' } }, 'e2b-*'), v6, { drop: null }],
          [m({ meta: { key: 'iifname' } }, o.not ?? 'lo', '!='), local, dport, { drop: null }],
        ]),
        ...(o.noForward
          ? []
          : chain('guard_forward', 'forward', 0, [
              [to, v6, { drop: null }],
              [to, replies, { accept: null }],
              [to, { drop: null }],
            ])),
        ...chain('guard_out', 'output', 0, [
          [to, v6, { drop: null }],
          [to, replies, { accept: null }],
          [
            to,
            m({ meta: { key: 'skuid' } }, o.uid ?? 0, '!='),
            { reject: { type: 'icmpx', expr: 'admin-prohibited' } },
          ],
        ]),
      ],
    };
  };

  it('the check: the generated table matches; another user, interface or port list, or a missing chain, does not', () => {
    expect(sandboxGuardTableProblems(listed(), fw)).toEqual([]);
    for (const o of [{ to: 'veth-*' }, { uid: 1000 }, { ports: ports.slice(1) }, { not: 'eth0' }, { noForward: true }])
      expect(sandboxGuardTableProblems(listed(o), fw), JSON.stringify(o)).not.toEqual([]);
  });

  it.skipIf(!canNetns)('in the kernel (root, nft): installs, and nft lists it back as the check expects', () => {
    const r = spawnSync('unshare', ['-n', 'sh', '-c', 'cat | nft -f - && nft -j list table inet asf_sandbox_guard'], {
      input: renderSandboxGuardNft(fw),
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(sandboxGuardTableProblems(JSON.parse(r.stdout), fw)).toEqual([]);
  });
});
