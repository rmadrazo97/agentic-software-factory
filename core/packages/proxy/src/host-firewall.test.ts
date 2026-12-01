import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HostFirewallRefused,
  hostFirewall,
  NON_PUBLIC_V4,
  probeHostFirewall,
  renderNft,
  resolversFromResolvConf,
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
