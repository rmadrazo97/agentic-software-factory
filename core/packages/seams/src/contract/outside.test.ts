// The controls of the "from outside" cases: what else than a refusal must fail them.
import { describe, expect, it } from 'vitest';
import {
  type Connects,
  connectsFromHere,
  expectCanConnect,
  expectSecondUnreachable,
  expectUnreachable,
} from './outside.js';

const addr = { host: '10.11.0.5', ports: [22, 49983], daemon: 49983 };
const daemonOnly: Connects = async ({ port }) => port === 49983;
const nothing: Connects = async () => false;

describe('expectUnreachable', () => {
  it('passes when only the daemon answers root, and nothing answers the place', async () => {
    await expectUnreachable('x', addr, nothing, daemonOnly);
  });
  it('fails when a port answers the place', async () => {
    await expect(expectUnreachable('x', addr, daemonOnly, daemonOnly)).rejects.toThrow('x → 49983');
  });
  it('fails when the sandbox does not answer root, or ends before the last try', async () => {
    await expect(expectUnreachable('x', addr, nothing, nothing)).rejects.toThrow('root on the host, before');
    let alive = true;
    const dies: Connects = async () => {
      alive = false;
      return false;
    };
    const root: Connects = async (to) => alive && daemonOnly(to);
    await expect(expectUnreachable('x', addr, dies, root)).rejects.toThrow('root on the host, after');
  });
  it('fails when another port than the daemon answers root', async () => {
    await expect(expectUnreachable('x', addr, nothing, async () => true)).rejects.toThrow('root on the host, before');
  });
});

describe('expectSecondUnreachable', () => {
  const allowed = { host: '10.0.0.1', port: 40000 };
  it('passes when the second reaches its proxy and not the first', async () => {
    await expectSecondUnreachable(addr, async (to) => to === allowed, allowed, daemonOnly);
  });
  it('fails when no command of the second works, or it reaches the first', async () => {
    await expect(expectSecondUnreachable(addr, nothing, allowed, daemonOnly)).rejects.toThrow('its proxy, before');
    const all: Connects = async () => true;
    await expect(expectSecondUnreachable(addr, all, allowed, daemonOnly)).rejects.toThrow('second sandbox → 22');
  });
  it('fails when the second stops working before the last try', async () => {
    let tries = 0;
    const breaks: Connects = async (to) => to === allowed && ++tries === 1;
    await expect(expectSecondUnreachable(addr, breaks, allowed, daemonOnly)).rejects.toThrow('its proxy, after');
  });
});

describe('expectCanConnect', () => {
  const beyond = { host: '198.18.255.6', port: 1 };
  const here = { hostAddress: '127.0.0.1', connects: connectsFromHere };
  it('a place on the host: it must reach the host', async () => {
    await expectCanConnect('x', here);
    await expect(expectCanConnect('x', { ...here, connects: nothing })).rejects.toThrow('x → this host');
  });
  it('a place whose way leads through the host must also reach beyond it', async () => {
    const forwards: Connects = async (to) => to === beyond || connectsFromHere(to);
    await expectCanConnect('x', { ...here, connects: forwards, beyond });
    const blocked: Connects = async (to) => to !== beyond && connectsFromHere(to);
    await expect(expectCanConnect('x', { ...here, connects: blocked, beyond })).rejects.toThrow('through this host');
  });
});
