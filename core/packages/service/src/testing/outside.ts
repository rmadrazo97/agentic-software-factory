// Where `egressContract`'s "from outside" cases connect from on a real KVM host (root, Linux; used by
// `conformance.real.test.ts` only): a user that is not root, a container on Docker's bridge, and
// another machine, which a network namespace stands in for. Nothing is left behind.
import { spawn } from 'node:child_process';
import type { OutsideVantage, OutsideVantages } from '@asf/seams/contract';

export interface Ran {
  /** null: ended by a signal (this file's own time limit). */
  code: number | null;
  stdout: string;
  stderr: string;
}
export type Run = (argv: string[], o?: { uid?: number; timeoutMs?: number }) => Promise<Ran>;

/** Embed 0.32.0's own Postgres image: on an E2B host it is there already. Used for its `nc`. */
const IMAGE = 'postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5';
/** `nobody`: no user of this host that E2B or the service runs as. */
const NOBODY = 65534;

const CONNECT = 'exec 3<>"/dev/tcp/$0/$1"';

/**
 * A machine on a network of this host: a namespace behind an interface of its own, routed through
 * the host. E2B lets the host's default interface forward to its microVMs, so the same is allowed
 * here; without that Docker's own policy would refuse, and the case would say nothing about ours.
 */
const OTHER_MACHINE = `
set -eu
clean() {
  iptables -D FORWARD -i asf-out0 -j ACCEPT
  iptables -D FORWARD -o asf-out0 -j ACCEPT
  ip link del asf-out0
  ip netns del asf-outside
}
clean >/dev/null 2>&1 || true
trap 'set +e; clean >/dev/null 2>&1' EXIT
ip netns add asf-outside
ip link add asf-out0 type veth peer name asf-out1 netns asf-outside
ip addr add 198.18.255.1/30 dev asf-out0
ip link set asf-out0 up
ip -n asf-outside addr add 198.18.255.2/30 dev asf-out1
ip -n asf-outside link set asf-out1 up
ip -n asf-outside route add default via 198.18.255.1
iptables -A FORWARD -i asf-out0 -j ACCEPT
iptables -A FORWARD -o asf-out0 -j ACCEPT
if ip netns exec asf-outside timeout 5 bash -c '${CONNECT}' "$1" "$2" 2>/dev/null; then echo open; else echo closed; fi
`;

const real: Run = (argv, o = {}) =>
  new Promise((resolve, reject) => {
    const [cmd = '', ...args] = argv;
    const child = spawn(cmd, args, {
      cwd: '/',
      env: { PATH: process.env.PATH ?? '/usr/sbin:/usr/bin:/sbin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: o.timeoutMs ?? 90_000,
      ...(o.uid === undefined ? {} : { uid: o.uid, gid: o.uid }),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });

const failed = (what: string, r: Ran) =>
  new Error(`${what} could not try to connect (exit ${r.code}): ${r.stderr.trim().slice(-300)}`);

export async function outsideVantages(run: Run = real): Promise<OutsideVantages> {
  const gateway = await run(['docker', 'network', 'inspect', 'bridge', '-f', '{{(index .IPAM.Config 0).Gateway}}']);
  if (gateway.code !== 0 || !gateway.stdout.trim()) throw failed('a container on the bridge', gateway);

  const hostUser: OutsideVantage = {
    hostAddress: '127.0.0.1',
    connects: async ({ host, port }) => {
      const r = await run(['/bin/bash', '-c', CONNECT, host, String(port)], { uid: NOBODY, timeoutMs: 5_000 });
      if (r.code === 0) return true;
      if (r.code === 1 || r.code === null) return false;
      throw failed('a user of the host', r);
    },
  };
  const bridgeContainer: OutsideVantage = {
    hostAddress: gateway.stdout.trim(),
    connects: async ({ host, port }) => {
      const nc = ['--entrypoint', 'nc', IMAGE, '-z', '-w', '5', host, String(port)];
      const r = await run(['docker', 'run', '--rm', '--network', 'bridge', ...nc]);
      if (r.code === 0) return true;
      if (r.code === 1) return false;
      throw failed('a container on the bridge', r);
    },
  };
  const otherMachine: OutsideVantage = {
    hostAddress: '198.18.255.1',
    connects: async ({ host, port }) => {
      const r = await run(['/bin/bash', '-c', OTHER_MACHINE, 'other-machine', host, String(port)]);
      const said = r.stdout.trim();
      if (r.code === 0 && (said === 'open' || said === 'closed')) return said === 'open';
      throw failed('another machine', r);
    },
  };
  return { hostUser, bridgeContainer, otherMachine };
}
