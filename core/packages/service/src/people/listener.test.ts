// The listener rule (plan-v0.8 3.1): loopback or a private address, never public, wildcard or
// link-local; each request's peer, Host and Origin checked against it.

import type { DeployListen } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { boundMatches, checkListen, checkRequest, classifyAddress } from './index.js';

describe('classifyAddress', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.8.9.10', 'loopback'],
    ['::1', 'loopback'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['10.1.2.3', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.10', 'private'],
    ['100.64.0.1', 'private'],
    ['fd12:3456::1', 'private'],
    ['::ffff:10.0.0.5', 'private'],
    ['0.0.0.0', 'unspecified'],
    ['::', 'unspecified'],
    ['169.254.169.254', 'link-local'],
    ['fe80::1', 'link-local'],
    ['172.32.0.1', 'public'],
    ['100.128.0.1', 'public'],
    ['8.8.8.8', 'public'],
    ['2001:db8::1', 'public'],
    ['::ffff:8.8.8.8', 'public'],
    ['224.0.0.1', 'public'],
    ['factory.internal', 'not-ip'],
    ['[::1]', 'not-ip'],
    ['fe80::1%eth0', 'not-ip'],
    ['', 'not-ip'],
  ])('%s → %s', (ip, want) => {
    expect(classifyAddress(ip)).toBe(want);
  });
});

describe('checkListen: no public listener', () => {
  const l = (host: string, names: string[] = []): DeployListen => ({ host, names });
  it('accepts loopback and private addresses', () => {
    for (const h of ['127.0.0.1', '::1', '10.0.0.4', '192.168.0.2', 'fd00::4']) expect(checkListen(l(h))).toEqual([]);
    expect(checkListen(l('10.0.0.4', ['factory.acme.internal']))).toEqual([]);
  });
  it.each([
    ['0.0.0.0', 'listen-wildcard'],
    ['::', 'listen-wildcard'],
    ['8.8.8.8', 'listen-public'],
    ['2001:db8::1', 'listen-public'],
    ['169.254.10.1', 'listen-link-local'],
    ['factory.acme.internal', 'listen-not-ip'],
    ['::ffff:10.0.0.4', 'listen-not-ip'],
  ])('refuses %s (%s)', (host, rule) => {
    expect(checkListen(l(host))).toEqual([rule]);
  });
  it('refuses a name that is an IP, a bare label or upper case', () => {
    for (const n of ['10.0.0.4', 'factory', 'Factory.acme.internal', 'a..b']) {
      expect(checkListen(l('10.0.0.4', [n]))).toEqual(['listen-bad-name']);
    }
  });
  it('the bound address must be the configured one', () => {
    expect(boundMatches('10.0.0.4', l('10.0.0.4'))).toBe(true);
    expect(boundMatches('::ffff:10.0.0.4', l('10.0.0.4'))).toBe(true);
    expect(boundMatches('fd00:0:0::4', l('fd00::4'))).toBe(true);
    expect(boundMatches('0.0.0.0', l('10.0.0.4'))).toBe(false);
    expect(boundMatches('10.0.0.5', l('10.0.0.4'))).toBe(false);
  });
});

describe('checkRequest', () => {
  const net: DeployListen = { host: '10.0.0.4', names: ['factory.acme.internal'] };
  const lo: DeployListen = { host: '127.0.0.1', names: [] };
  const ok = { remoteAddress: '10.0.9.9', host: '10.0.0.4:7461', origin: undefined };

  it('a private peer with the listen address or a configured name passes', () => {
    expect(checkRequest(ok, net, 7461)).toBeNull();
    expect(checkRequest({ ...ok, host: 'Factory.Acme.Internal:7461' }, net, 7461)).toBeNull();
    expect(checkRequest({ ...ok, remoteAddress: '::ffff:192.168.3.3' }, net, 7461)).toBeNull();
    expect(checkRequest({ ...ok, remoteAddress: '127.0.0.1' }, net, 7461)).toBeNull();
  });
  it('a public, link-local or missing peer is refused', () => {
    for (const r of ['8.8.8.8', '::ffff:1.1.1.1', '169.254.169.254', undefined]) {
      expect(checkRequest({ ...ok, remoteAddress: r }, net, 7461)).toBe('peer');
    }
  });
  it('on loopback, only a loopback peer and loopback Host pass', () => {
    const base = { remoteAddress: '127.0.0.1', host: '127.0.0.1:7461', origin: undefined };
    expect(checkRequest(base, lo, 7461)).toBeNull();
    expect(checkRequest({ ...base, host: 'localhost:7461' }, lo, 7461)).toBeNull();
    expect(checkRequest({ ...base, remoteAddress: '10.0.0.9' }, lo, 7461)).toBe('peer');
  });
  it('a rebinding Host, a wrong port or no Host is refused', () => {
    for (const host of [
      'evil.example:7461',
      '10.0.0.4:80',
      '10.0.0.4',
      'localhost:7461',
      '[10.0.0.4]:7461',
      undefined,
    ]) {
      expect(checkRequest({ ...ok, host }, net, 7461)).toBe('host');
    }
  });
  it('IPv6 Host is bracketed', () => {
    const v6: DeployListen = { host: 'fd00::4', names: [] };
    const r = { remoteAddress: 'fd00::9', host: '[fd00::4]:7461', origin: undefined };
    expect(checkRequest(r, v6, 7461)).toBeNull();
    expect(checkRequest({ ...r, host: 'fd00::4:7461' }, v6, 7461)).toBe('host');
  });
  it('any Origin header is refused (a browser page)', () => {
    expect(checkRequest({ ...ok, origin: 'http://10.0.0.4:7461' }, net, 7461)).toBe('origin');
    expect(checkRequest({ ...ok, origin: 'null' }, net, 7461)).toBe('origin');
  });
});
