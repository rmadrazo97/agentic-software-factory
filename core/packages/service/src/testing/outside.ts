// Where `egressContract`'s "from outside" cases connect from on a real KVM host (root, Linux; used by
// `conformance.real.test.ts` only): a user that is not root, a container on Docker's bridge, and
// another machine, which a network namespace stands in for. `close` leaves nothing behind.
import { spawn } from 'node:child_process';
import type { ForwardedVantage, OutsideVantage, OutsideVantages } from '@asf/seams/contract';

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

const FAR = '198.18.255.6';
const FAR_PORT = 8099;

/** Two namespaces, each behind an interface of its own and routed through the host. */
const CLEAN = `
iptables -D FORWARD -i asf-out0 -j ACCEPT
iptables -D FORWARD -o asf-out0 -j ACCEPT
ip netns pids asf-beyond | xargs -r kill
for i in out far; do ip link del "asf-$i"0; done
for n in outside beyond; do ip netns del "asf-$n"; done
true`;
/**
 * `asf-outside` is a machine on a network of this host. E2B lets the host's default interface
 * forward to its microVMs, so the same is allowed here, ahead of any rule that refuses: without it
 * Docker's own policy, or a rule of this host, would refuse the stand-in and hide what a real
 * machine reaches. `asf-beyond` holds a listener that the other places must reach through the host;
 * nothing is allowed for it, so that it shows whether the host forwards for them at all.
 */
const SET_UP = `
{ ${CLEAN}; } >/dev/null 2>&1
set -eu
machine() { # <namespace> <interface> <the host's address> <its own>
  ip netns add "$1"
  ip link add "$2"0 type veth peer name "$2"1 netns "$1"
  ip addr add "$3/30" dev "$2"0
  ip link set "$2"0 up
  ip -n "$1" addr add "$4/30" dev "$2"1
  ip -n "$1" link set "$2"1 up
  ip -n "$1" route add default via "$3"
}
machine asf-outside asf-out 198.18.255.1 198.18.255.2
machine asf-beyond asf-far 198.18.255.5 ${FAR}
iptables -I FORWARD -i asf-out0 -j ACCEPT
iptables -I FORWARD -o asf-out0 -j ACCEPT
ip netns exec asf-beyond "$1" -e 'require("net").createServer((s) => s.end()).listen(${FAR_PORT}, "${FAR}")' >/dev/null 2>&1 &
for _ in $(seq 50); do
  if timeout 1 bash -c '${CONNECT}' ${FAR} ${FAR_PORT} 2>/dev/null; then exit 0; fi
  sleep 0.1
done
echo 'the listener beyond the host does not answer' >&2
exit 1`;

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

/** Sets the places up; `close` takes them down. */
export async function outsideVantages(run: Run = real): Promise<OutsideVantages & { close: () => Promise<void> }> {
  const gateway = await run(['docker', 'network', 'inspect', 'bridge', '-f', '{{(index .IPAM.Config 0).Gateway}}']);
  if (gateway.code !== 0 || !gateway.stdout.trim()) throw failed('a container on the bridge', gateway);

  const close = async () => {
    await run(['/bin/bash', '-c', CLEAN]);
  };
  const up = await run(['/bin/bash', '-c', SET_UP, 'set-up', process.execPath]);
  if (up.code !== 0) {
    await close();
    throw failed('another machine', up);
  }
  const beyond = { host: FAR, port: FAR_PORT };

  const hostUser: OutsideVantage = {
    hostAddress: '127.0.0.1',
    connects: async ({ host, port }) => {
      const r = await run(['/bin/bash', '-c', CONNECT, host, String(port)], { uid: NOBODY, timeoutMs: 5_000 });
      if (r.code === 0) return true;
      if (r.code === 1 || r.code === null) return false;
      throw failed('a user of the host', r);
    },
  };
  const bridgeContainer: ForwardedVantage = {
    beyond,
    hostAddress: gateway.stdout.trim(),
    connects: async ({ host, port }) => {
      const nc = ['--entrypoint', 'nc', IMAGE, '-z', '-w', '5', host, String(port)];
      const r = await run(['docker', 'run', '--rm', '--network', 'bridge', ...nc]);
      if (r.code === 0) return true;
      if (r.code === 1) return false;
      throw failed('a container on the bridge', r);
    },
  };
  const otherMachine: ForwardedVantage = {
    beyond,
    hostAddress: '198.18.255.1',
    connects: async ({ host, port }) => {
      const inside = ['ip', 'netns', 'exec', 'asf-outside', 'timeout', '5', '/bin/bash', '-c', CONNECT];
      const r = await run([...inside, host, String(port)]);
      if (r.code === 0) return true;
      // 1: refused, by bash or by `ip` without its namespace; `ip` says so. 124: no answer in time.
      if ((r.code === 1 && !r.stderr.includes('namespace')) || r.code === 124) return false;
      throw failed('another machine', r);
    },
  };
  return { hostUser, bridgeContainer, otherMachine, close };
}
