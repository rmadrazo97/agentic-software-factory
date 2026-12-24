// The "nothing comes in" half of `egressContract`'s boundary group: places to connect to a sandbox
// from, and what makes "refused" mean something. A connection that fails for another reason (the
// sandbox is gone, the address is wrong, the place has no network) must fail the case, not pass it.
import net, { type AddressInfo } from 'node:net';
import { expect } from 'vitest';
import type { HostPort } from './net.js';

/** A sandbox as connected to from outside it. */
export interface SandboxAddress {
  host: string;
  /** The ports to try: `daemon`, and those a sandbox of this kind could be listening on. */
  ports: number[];
  /** The sandbox's own daemon: of `ports` the only one that answers, and only root on the host. */
  daemon: number;
}

export type Connects = (to: HostPort) => Promise<boolean>;

/** A place outside every sandbox to connect from. */
export interface OutsideVantage {
  /** This host as seen from there. The suite listens on it, to know that the place can connect at all. */
  hostAddress: string;
  /** True: a TCP connection opened. False: refused, or no answer. Throws when it could not try. */
  connects: Connects;
}

/** A place whose way to a sandbox leads through the host. */
export interface ForwardedVantage extends OutsideVantage {
  /** A listener behind this host, as a sandbox is: it must be reached, or the host forwards nothing from there. */
  beyond: HostPort;
}

/** Where the "from outside" cases connect from, by what the case calls it. */
export interface OutsideVantages {
  hostUser: OutsideVantage;
  bridgeContainer: ForwardedVantage;
  otherMachine: ForwardedVantage;
}

export const OUTSIDE: Record<keyof OutsideVantages, string> = {
  hostUser: 'a user of the host that is not root',
  bridgeContainer: 'a container on a bridge of the host',
  otherMachine: 'another machine',
};

/** The place can connect to this host and, where its way leads through the host, beyond it. */
export async function expectCanConnect(who: string, from: OutsideVantage | ForwardedVantage): Promise<void> {
  const listener = net.createServer((s) => s.destroy());
  await new Promise<void>((resolve) => listener.listen(0, '0.0.0.0', resolve));
  try {
    const { port } = listener.address() as AddressInfo;
    expect(await from.connects({ host: from.hostAddress, port }), `${who} → this host`).toBe(true);
  } finally {
    listener.close();
  }
  if ('beyond' in from) expect(await from.connects(from.beyond), `${who} → through this host`).toBe(true);
}

/**
 * No port of the sandbox answers `connects`, while its daemon, and only that, answers root on the
 * host: before the first try and after the last, so a sandbox that ended meanwhile fails.
 */
export async function expectUnreachable(
  who: string,
  addr: SandboxAddress,
  connects: Connects,
  root: Connects = connectsFromHere,
): Promise<void> {
  const answersRoot = async (when: string) => {
    const open = await Promise.all(addr.ports.map((port) => root({ host: addr.host, port })));
    expect(
      addr.ports.filter((_, i) => open[i]),
      `the ports that answer root on the host, ${when}`,
    ).toEqual([addr.daemon]);
  };
  await answersRoot('before');
  for (const port of addr.ports) expect(await connects({ host: addr.host, port }), `${who} → ${port}`).toBe(false);
  await answersRoot('after');
}

/**
 * The same for a second sandbox. It must reach the one place it may, `allowed` (its proxy): one in
 * which no command runs at all reaches nothing either. Asked before the first try and after the last.
 */
export async function expectSecondUnreachable(
  addr: SandboxAddress,
  second: Connects,
  allowed: HostPort,
  root: Connects = connectsFromHere,
): Promise<void> {
  expect(await second(allowed), 'a second sandbox → its proxy, before').toBe(true);
  await expectUnreachable('a second sandbox', addr, second, root);
  expect(await second(allowed), 'a second sandbox → its proxy, after').toBe(true);
}

/** From this process, which the real suite runs as root on the host. */
export function connectsFromHere(to: HostPort): Promise<boolean> {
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
