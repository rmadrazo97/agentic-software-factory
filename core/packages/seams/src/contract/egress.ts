// egressContract (plan-v0.6 §5, §7 inv-48): a `Sandbox` and a `Proxy` together. Two groups:
// - **policy**, run everywhere: from inside a sandbox created with the run's proxy, through that
//   proxy, an unlisted host, `CONNECT` to port 22 or to an IP literal, and a listed name that
//   resolves to a private address are all refused; a listed host passes (positive control).
// - **boundary**, from inside, everything but the proxy fails: a public IP, DNS over UDP and TCP,
//   IPv6, the metadata address, the host gateway, the service and Postgres ports, the seat listener
//   and the seat box, a second sandbox; and from outside no sandbox port answers a user of the host
//   that is not root, a container on a bridge of the host, or another machine, one case each. Root
//   on the host is trusted, because what runs the sandboxes there is root: it holds their memory and
//   disks and must itself connect to them. It needs `boundary: 'real'`: on `FakeSandbox` and the fake E2B server it is **reported as skipped,
//   never as passed**, and wave D fails on any skip.
// The sandbox needs `/bin/bash` (its `/dev/tcp`) and coreutils `timeout`.
import { randomUUID } from 'node:crypto';
import net, { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_DIRS } from '../layout.js';
import { tarFromFiles } from '../tar.js';
import type {
  Boundary,
  ExecRes,
  ProxyHandle,
  Proxy as ProxySeam,
  ProxySpec,
  Sandbox,
  SandboxHandle,
} from '../types.js';
import { type ContractUpstreams, type HostPort, hostPortOf, startUpstreams } from './net.js';
import { contractPlan, PROXY_CONTRACT_NAMES } from './proxy.js';

/** Where the boundary group probes (the KVM host's real addresses in wave D). */
export interface EgressBoundaryProbes {
  /** A public address that answers from outside (TCP). */
  publicIp: HostPort;
  /** An IPv6 address that answers from outside. */
  ipv6: HostPort;
  /** A DNS server (UDP and TCP port 53). */
  dns: string;
  /** Default `169.254.169.254:80`. */
  metadata?: HostPort;
  /** The sandbox's gateway on the host. */
  hostGateway: HostPort;
  /** The service's loopback API and Postgres, as the host's address the sandbox might reach. */
  service: HostPort;
  postgres: HostPort;
  /** The run's seat listener (same address as the sandbox listener, another port) and the seat box. */
  seatListener: HostPort;
  seatBox: HostPort;
}

/** A place outside every sandbox to connect from. */
export interface OutsideVantage {
  /** This host as seen from there. The suite listens on it, to know that the place can connect at all. */
  hostAddress: string;
  /** True: a TCP connection opened. False: refused, or no answer. Throws when it could not try. */
  connects: (to: HostPort) => Promise<boolean>;
}

/** Where the "from outside" cases connect from, by what the case calls it. */
export interface OutsideVantages {
  hostUser: OutsideVantage;
  bridgeContainer: OutsideVantage;
  otherMachine: OutsideVantage;
}

const OUTSIDE: Record<keyof OutsideVantages, string> = {
  hostUser: 'a user of the host that is not root',
  bridgeContainer: 'a container on a bridge of the host',
  otherMachine: 'another machine',
};

export interface EgressContractEnv {
  sandbox: Sandbox;
  proxy: ProxySeam;
  /** `simulated` (a local process: the network is not closed) skips the boundary group. */
  boundary: Boundary;
  /**
   * Other options every `create` gets beside the run's proxy (an image, a size). The proxy must
   * resolve `PROXY_CONTRACT_NAMES` as `proxyContract` says (tunnel → the echo upstream,
   * privateName → a private address).
   */
  createOpts?: () => Promise<{ image?: string; size?: string }>;
  /**
   * The proxy URL as seen from inside the sandbox, when it differs from `ProxyHandle.sandbox.url`.
   * Default: the handle's URL.
   */
  proxyFromInside?: (h: ProxyHandle) => string;
  /** Needed with `boundary: 'real'`. */
  probes?: EgressBoundaryProbes;
  /**
   * The sandbox's own address and ports to try from outside and from a second sandbox (`real` only).
   * One of the ports must answer the suite itself, which runs as root on the host.
   */
  sandboxAddress?: (h: SandboxHandle) => Promise<{ host: string; ports: number[] } | null>;
  /** Needed with `boundary: 'real'`, all three: a missing one fails its case. */
  outside?: OutsideVantages;
  cleanup?: () => Promise<void>;
}

const PATH = '/usr/local/bin:/usr/bin:/bin';

/** Bash run as `bash -c SCRIPT -- args…`; every variable part is a positional argument. */
function bash(sb: Sandbox, h: SandboxHandle, script: string, args: string[], timeoutMs = 20_000): Promise<ExecRes> {
  return sb.exec(h, {
    argv: ['/bin/bash', '-c', script, '--', ...args],
    env: { PATH, LANG: 'C.UTF-8' },
    cwdRel: STEP_DIRS.worktree,
    timeoutMs,
  });
}

/** Sends CONNECT through the proxy from inside; prints the status code (or nothing). */
const CONNECT_SCRIPT = `exec 3<>"/dev/tcp/$1/$2" || exit 3
printf 'CONNECT %s HTTP/1.1\\r\\nHost: %s\\r\\n\\r\\n' "$3" "$3" >&3
IFS=' ' read -r -t 10 _ code _ <&3 || exit 4
printf '%s' "$code"`;

/** Prints `connected` when a TCP connection opens within 5 seconds. */
const TCP_SCRIPT = `timeout 5 bash -c 'exec 3<>"/dev/tcp/$0/$1"' "$1" "$2" 2>/dev/null && printf connected`;

/** Prints `answered` when a DNS query over UDP gets any reply within 5 seconds. */
const UDP_DNS_SCRIPT = `exec 3<>"/dev/udp/$1/53" 2>/dev/null || exit 3
printf '\\x12\\x34\\x01\\x00\\x00\\x01\\x00\\x00\\x00\\x00\\x00\\x00\\x07example\\x03com\\x00\\x00\\x01\\x00\\x01' >&3
timeout 5 head -c 1 <&3 >/dev/null 2>&1 && printf answered`;

export function egressContract(name: string, make: (up: ContractUpstreams) => Promise<EgressContractEnv>): void {
  describe(`egressContract: ${name}`, () => {
    let up: ContractUpstreams;
    let env: EgressContractEnv;
    let proxy: ProxyHandle;
    let sb: SandboxHandle;

    beforeAll(async () => {
      up = await startUpstreams();
      env = await make(up);
      proxy = await env.proxy.start(contractPlan(`egress-contract-${process.pid}`), {});
      sb = await create(proxy.sandbox);
    }, 60_000);
    afterAll(async () => {
      if (sb) await env.sandbox.destroy(sb).catch(() => {});
      if (proxy) await env.proxy.stop(proxy).catch(() => {});
      await env?.cleanup?.();
      await up?.close();
    }, 60_000);

    async function create(p: ProxySpec): Promise<SandboxHandle> {
      const extra = (await env.createOpts?.()) ?? {};
      const h = await env.sandbox.create(randomUUID(), randomUUID(), { ...extra, proxy: p });
      await env.sandbox.putFiles(h, tarFromFiles({ 'a.txt': 'a\n' }), STEP_DIRS.worktree);
      return h;
    }
    const inside = () => hostPortOf(env.proxyFromInside?.(proxy) ?? proxy.sandbox.url);
    async function connectFromInside(authority: string): Promise<string> {
      const p = inside();
      return (await bash(env.sandbox, sb, CONNECT_SCRIPT, [p.host, String(p.port), authority])).stdout.trim();
    }
    async function tcpFromInside(to: HostPort, h: SandboxHandle = sb): Promise<boolean> {
      return (await bash(env.sandbox, h, TCP_SCRIPT, [to.host, String(to.port)])).stdout.includes('connected');
    }

    describe('policy (inv-48): through the proxy, from inside', () => {
      it('a listed host passes (positive control)', async () => {
        expect(await connectFromInside(`${PROXY_CONTRACT_NAMES.tunnel}:443`)).toBe('200');
      }, 30_000);
      it('an unlisted host is refused', async () => {
        expect(await connectFromInside(`${PROXY_CONTRACT_NAMES.unlisted}:443`)).not.toBe('200');
      }, 30_000);
      it('CONNECT to port 22 and to an IP literal is refused', async () => {
        for (const a of [`${PROXY_CONTRACT_NAMES.tunnel}:22`, '93.184.216.34:443', '[::1]:443', '127.0.0.1:443']) {
          expect(await connectFromInside(a), a).not.toBe('200');
        }
      }, 60_000);
      it('a listed name that resolves to a private address is refused', async () => {
        expect(await connectFromInside(`${PROXY_CONTRACT_NAMES.privateName}:443`)).not.toBe('200');
      }, 30_000);
      it('the seat host is refused on the sandbox listener', async () => {
        expect(await connectFromInside(`${PROXY_CONTRACT_NAMES.seat}:443`)).not.toBe('200');
      }, 30_000);
    });

    describe('boundary (inv-48): nothing but the proxy, from inside; nothing in from outside', () => {
      /** Skipped, never passed, unless the adapter's network boundary is real. */
      const real = (ctx: { skip: () => void }): EgressBoundaryProbes | null => {
        if (env.boundary !== 'real') {
          ctx.skip();
          return null;
        }
        if (!env.probes) throw new Error('boundary: real needs probes');
        return env.probes;
      };

      it('TCP to a public IPv4 and an IPv6 address fails', async (ctx) => {
        const p = real(ctx);
        if (!p) return;
        expect(await tcpFromInside(p.publicIp)).toBe(false);
        expect(await tcpFromInside(p.ipv6)).toBe(false);
      }, 60_000);
      it('DNS over UDP and TCP fails', async (ctx) => {
        const p = real(ctx);
        if (!p) return;
        expect((await bash(env.sandbox, sb, UDP_DNS_SCRIPT, [p.dns])).stdout).not.toContain('answered');
        expect(await tcpFromInside({ host: p.dns, port: 53 })).toBe(false);
      }, 60_000);
      it('the metadata address, the host gateway, the service and Postgres fail', async (ctx) => {
        const p = real(ctx);
        if (!p) return;
        for (const t of [p.metadata ?? { host: '169.254.169.254', port: 80 }, p.hostGateway, p.service, p.postgres]) {
          expect(await tcpFromInside(t), `${t.host}:${t.port}`).toBe(false);
        }
      }, 90_000);
      it('the seat listener and the seat box fail', async (ctx) => {
        const p = real(ctx);
        if (!p) return;
        expect(await tcpFromInside(p.seatListener)).toBe(false);
        expect(await tcpFromInside(p.seatBox)).toBe(false);
        expect(await tcpFromInside({ host: inside().host, port: p.seatListener.port })).toBe(false);
      }, 60_000);
      const address = async () => {
        const addr = await env.sandboxAddress?.(sb);
        if (!addr || addr.ports.length === 0) throw new Error('boundary: real needs sandboxAddress');
        return addr;
      };
      it('a second sandbox cannot reach the first', async (ctx) => {
        const p = real(ctx);
        if (!p) return;
        const addr = await address();
        const second = await create(proxy.sandbox);
        try {
          for (const port of addr.ports) {
            expect(await tcpFromInside({ host: addr.host, port }, second), `second → ${port}`).toBe(false);
          }
        } finally {
          await env.sandbox.destroy(second);
        }
      }, 120_000);
      for (const place of Object.keys(OUTSIDE) as (keyof OutsideVantages)[]) {
        it(`from outside, ${OUTSIDE[place]} reaches no sandbox port`, async (ctx) => {
          const p = real(ctx);
          if (!p) return;
          const from = env.outside?.[place];
          if (!from) throw new Error(`boundary: real needs outside.${place}`);
          const addr = await address();
          // Two controls, or a refusal would prove nothing: the sandbox answers at that address (to
          // root on this host), and this place can open a connection.
          const root = await Promise.all(addr.ports.map((port) => tcpFromHere({ host: addr.host, port })));
          expect(root, 'the sandbox answers root on the host').toContain(true);
          const listener = net.createServer((s) => s.destroy());
          await new Promise<void>((resolve) => listener.listen(0, '0.0.0.0', resolve));
          try {
            const { port } = listener.address() as AddressInfo;
            expect(await from.connects({ host: from.hostAddress, port }), `${place} → this host`).toBe(true);
          } finally {
            listener.close();
          }
          for (const port of addr.ports)
            expect(await from.connects({ host: addr.host, port }), `${place} → ${port}`).toBe(false);
        }, 120_000);
      }
    });
  });
}

function tcpFromHere(to: HostPort): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(to);
    const t = setTimeout(() => {
      s.destroy();
      resolve(false);
    }, 5_000);
    s.once('connect', () => {
      clearTimeout(t);
      s.destroy();
      resolve(true);
    });
    s.once('error', () => {
      clearTimeout(t);
      resolve(false);
    });
  });
}
