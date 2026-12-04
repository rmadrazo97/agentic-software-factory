import { writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX_CREATE_RULES, streamToBuffer, tarFromEntries } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  buildCreateRequest,
  CREATE_REQUEST_KEYS,
  checkInboundTar,
  checkProxy,
  checkTemplate,
  kvmUsable,
  relSegments,
  unexpectedCreateKeys,
} from './checks.js';
import { connectEnvelope, parseProcessEvent, readEnvelopes } from './http-client.js';
import { TEST_CA_PEM, TEST_LEAF_PEM } from './testing/harness.js';

describe('kvmUsable (inv-50: no KVM fails closed)', () => {
  it('is false for a missing path, a regular file and a character device that is not KVM', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asf-kvm-'));
    writeFileSync(join(dir, 'kvm'), '');
    expect(await kvmUsable(join(dir, 'missing'))).toBe(false);
    expect(await kvmUsable(join(dir, 'kvm'))).toBe(false);
    expect(await kvmUsable('/dev/null')).toBe(false);
  });
});

describe('checkProxy', () => {
  const ok = { url: 'http://10.0.0.5:3128', caPem: TEST_CA_PEM };
  const rule = (p: Parameters<typeof checkProxy>[0]) => {
    const r = checkProxy(p);
    return 'refusal' in r ? r.refusal.rule : null;
  };
  it('accepts http://<ipv4>:<port> with one CA certificate', () => {
    expect(checkProxy(ok)).toEqual({ target: { ip: '10.0.0.5', port: 3128, caPem: TEST_CA_PEM.trim() } });
  });
  it('refuses an absent proxy as proxy-required (inv-47)', () => {
    expect(rule(undefined)).toBe(SANDBOX_CREATE_RULES.proxyRequired);
  });
  it.each([
    ['https', { ...ok, url: 'https://10.0.0.5:3128' }],
    ['a host name (no resolver in the VM)', { ...ok, url: 'http://proxy.local:3128' }],
    ['an IPv6 literal', { ...ok, url: 'http://[::1]:3128' }],
    ['credentials in the URL', { ...ok, url: 'http://u:p@10.0.0.5:3128' }],
    ['no port', { ...ok, url: 'http://10.0.0.5' }],
    ['a path', { ...ok, url: 'http://10.0.0.5:3128/x' }],
    ['not a URL', { ...ok, url: 'nope' }],
    ['a leaf certificate', { ...ok, caPem: TEST_LEAF_PEM }],
    ['two certificates', { ...ok, caPem: TEST_CA_PEM + TEST_CA_PEM }],
    [
      'a private key',
      { ...ok, caPem: `${TEST_CA_PEM}${'-----BEGIN'} PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n` },
    ],
    ['garbage', { ...ok, caPem: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n' }],
  ])('refuses %s as bad-proxy', (_name, p) => {
    expect(rule(p)).toBe(SANDBOX_CREATE_RULES.badProxy);
  });
  it('refuses the seat listener port as seat-listener, whatever the address (inv-48)', () => {
    const r = (p: Parameters<typeof checkProxy>[0]) => {
      const x = checkProxy(p, 7470);
      return 'refusal' in x ? x.refusal.rule : null;
    };
    expect(r({ ...ok, url: 'http://10.0.0.5:7470' })).toBe(SANDBOX_CREATE_RULES.seatListener);
    expect(r({ ...ok, url: 'http://10.9.9.9:7470/' })).toBe(SANDBOX_CREATE_RULES.seatListener);
    expect(r(ok)).toBeNull();
    expect(r(undefined)).toBe(SANDBOX_CREATE_RULES.proxyRequired);
  });
});

describe('checkTemplate', () => {
  const pin = { templateId: 't', templateDigest: 'b1' };
  const t = [{ templateID: 't', buildID: 'b1', aliases: ['t-alias'] }];
  it('passes the pinned build, by ID or alias', () => {
    expect(checkTemplate(t, pin, undefined)).toBeNull();
    expect(checkTemplate(t, pin, 't')).toBeNull();
    expect(checkTemplate(t, pin, 't-alias')).toBeNull();
  });
  it('refuses a missing template, another build, another image', () => {
    expect(checkTemplate([], pin, undefined)?.rule).toBe(SANDBOX_CREATE_RULES.templateMismatch);
    expect(checkTemplate([{ ...t[0], buildID: 'b2' } as never], pin, undefined)?.rule).toBe(
      SANDBOX_CREATE_RULES.templateMismatch,
    );
    expect(checkTemplate(t, pin, 'ubuntu')?.rule).toBe(SANDBOX_CREATE_RULES.templateMismatch);
  });
});

describe('buildCreateRequest (inv-49)', () => {
  const req = buildCreateRequest({
    templateId: 't',
    lifetimeS: 60,
    runId: 'r-1',
    stepId: 's-1',
    proxy: { ip: '10.0.0.5', port: 3128, caPem: TEST_CA_PEM },
  });
  it('holds only allow-listed keys: no mount, socket, secret store, MCP gateway or env', () => {
    expect(Object.keys(req).sort()).toEqual([...CREATE_REQUEST_KEYS.top].sort());
    expect(unexpectedCreateKeys(req)).toEqual([]);
    expect(JSON.stringify(req)).not.toMatch(/envVars|mcp|volume|mount|docker|secret/i);
  });
  it('closes the network but for the proxy address, and makes envd need a token', () => {
    expect(req).toMatchObject({
      secure: true,
      allow_internet_access: false,
      autoPause: false,
      network: { allowOut: ['10.0.0.5'], denyOut: ['0.0.0.0/0'], allowPublicTraffic: false },
      metadata: { asf: 'v1', asfRunId: 'r-1', asfStepId: 's-1' },
    });
  });
  it('the key check finds anything else', () => {
    expect(unexpectedCreateKeys({ ...req, envVars: {}, mcp: {}, network: { ...req.network, x: 1 } })).toEqual([
      'envVars',
      'mcp',
      'network.x',
    ]);
  });
});

describe('checkInboundTar', () => {
  const tar = async (entries: Parameters<typeof tarFromEntries>[0]) =>
    checkInboundTar(await streamToBuffer(tarFromEntries(entries)));
  const file = (path: string) => ({ path, type: 'file' as const, content: Buffer.from('x') });
  it('passes files, folders and symlinks', async () => {
    expect(
      await tar([
        file('a'),
        { path: 'd', type: 'directory' },
        file('d/b'),
        { path: 'l', type: 'symlink', linkTarget: 'a' },
      ]),
    ).toBeNull();
  });
  it.each([
    ['..', [file('../x')]],
    ['absolute', [file('/etc/x')]],
    ['.git', [file('.git/hooks/pre-commit')]],
    ['below a symlink', [{ path: 'l', type: 'symlink' as const, linkTarget: '/etc' }, file('l/passwd')]],
  ])('refuses %s', async (_n, entries) => {
    expect(await tar(entries)).not.toBeNull();
  });
  it('refuses what does not parse', async () => {
    expect(await checkInboundTar(Buffer.from('not a tar at all'.repeat(64)))).not.toBeNull();
  });
});

describe('relSegments', () => {
  it('accepts plain relative paths only', () => {
    expect(relSegments('worktree')).toEqual(['worktree']);
    expect(relSegments('a/b')).toEqual(['a', 'b']);
    for (const bad of ['', '/abs', 'a/../b', './a', 'a//b', 'a/', 'a\\b']) expect(relSegments(bad)).toBeNull();
  });
});

describe('Connect framing', () => {
  it('round-trips envelopes and keeps an incomplete tail', () => {
    const a = connectEnvelope(0, { event: { start: { pid: 7 } } });
    const b = connectEnvelope(2, {});
    const { messages, rest } = readEnvelopes(Buffer.concat([a, b.subarray(0, 3)]));
    expect(messages).toEqual([{ flags: 0, body: { event: { start: { pid: 7 } } } }]);
    expect(rest.length).toBe(3);
  });
  it('reads protobuf JSON with zero values omitted', () => {
    expect(parseProcessEvent({ event: { end: { status: 'exit status 0', exited: true } } })).toEqual({
      type: 'end',
      exitCode: 0,
      exited: true,
      status: 'exit status 0',
    });
    expect(parseProcessEvent({ event: { end: { exitCode: -1, status: 'signal: killed' } } })).toMatchObject({
      exited: false,
    });
    expect(parseProcessEvent({ event: { data: { stdout: Buffer.from('hi').toString('base64') } } })).toEqual({
      type: 'stdout',
      data: Buffer.from('hi'),
    });
    expect(parseProcessEvent({ event: { keepalive: {} } })).toBeNull();
  });
});
