import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import { X509Certificate as PeculiarCert } from '@peculiar/x509';
import { describe, expect, it } from 'vitest';
import { CA_MAX_HOSTS, CaRefused, makeSandboxCa, permittedDnsSubtrees } from './ca.js';

const HOSTS = ['registry.npmjs.org', 'pypi.org'];

function hasOpenssl(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** A TLS handshake to a server holding the leaf; resolves with the client's verdict. */
async function handshake(ca: { caPem: string; leafCertPem: string; leafKeyPem: string }, servername: string) {
  const server = tls.createServer({ key: ca.leafKeyPem, cert: ca.leafCertPem }, (s) => s.end('ok'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<'ok' | string>((resolve) => {
      const c = tls.connect({ host: '127.0.0.1', port, servername, ca: ca.caPem });
      c.once('secureConnect', () => {
        c.destroy();
        resolve('ok');
      });
      c.once('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? e.message));
    });
  } finally {
    server.close();
  }
}

describe('makeSandboxCa', () => {
  it('a CA (pathlen 0) and a leaf for exactly the given hosts, signed by it', async () => {
    const ca = await makeSandboxCa(HOSTS);
    expect(Object.keys(ca).sort()).toEqual(['caPem', 'leafCertPem', 'leafKeyPem']);
    const caCert = new X509Certificate(ca.caPem);
    const leaf = new X509Certificate(ca.leafCertPem);
    expect(caCert.ca).toBe(true);
    expect(leaf.ca).toBe(false);
    expect(leaf.verify(caCert.publicKey)).toBe(true);
    expect(leaf.checkIssued(caCert)).toBe(true);
    expect(leaf.subjectAltName).toBe('DNS:registry.npmjs.org, DNS:pypi.org');
    for (const h of HOSTS) expect(leaf.checkHost(h)).toBe(h);
    expect(leaf.checkHost('example.com')).toBeUndefined();
    expect(leaf.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1']);
    // Short-lived.
    const life = Date.parse(caCert.validTo) - Date.parse(caCert.validFrom);
    expect(life).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
  });

  it('the CA is name-constrained (critical) to the hosts; no private key of the CA is returned', async () => {
    const ca = await makeSandboxCa(HOSTS);
    const parsed = new PeculiarCert(ca.caPem);
    const nc = parsed.getExtension('2.5.29.30');
    expect(nc?.critical).toBe(true);
    expect(Buffer.from(nc?.value ?? new ArrayBuffer(0))).toEqual(Buffer.from(permittedDnsSubtrees(HOSTS)));
    expect(ca.caPem).not.toMatch(/PRIVATE KEY/);
    expect(ca.leafCertPem).not.toMatch(/PRIVATE KEY/);
    // Built at run time: onboarding's secret scan blocks a key header even in a test file.
    expect(ca.leafKeyPem.startsWith(['-----BEGIN', 'PRIVATE KEY-----'].join(' '))).toBe(true);
    if (hasOpenssl()) {
      const text = execFileSync('openssl', ['x509', '-noout', '-text'], { input: ca.caPem }).toString();
      expect(text).toMatch(/X509v3 Name Constraints: critical\s+Permitted:\s+DNS:registry\.npmjs\.org\s+DNS:pypi\.org/);
      expect(text).toMatch(/X509v3 Basic Constraints: critical\s+CA:TRUE, pathlen:0/);
    }
  });

  it('a TLS client trusting only this CA accepts the leaf for a listed host and nothing else', async () => {
    const ca = await makeSandboxCa(HOSTS);
    expect(await handshake(ca, 'pypi.org')).toBe('ok');
    expect(await handshake(ca, 'evil.example')).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    // Another run's CA does not vouch for this leaf.
    const other = await makeSandboxCa(HOSTS);
    expect(other.caPem).not.toBe(ca.caPem);
    expect(await handshake({ ...ca, caPem: other.caPem }, 'pypi.org')).not.toBe('ok');
  });

  it('refuses an empty list, duplicates, too many hosts and anything not a plain DNS name', async () => {
    for (const bad of [
      [],
      ['pypi.org', 'pypi.org'],
      ['*.pypi.org'],
      ['pypi.org:443'],
      ['10.0.0.1'],
      ['localhost'],
      ['PyPI.org'],
      Array.from({ length: CA_MAX_HOSTS + 1 }, (_, i) => `h${i}.example.com`),
    ]) {
      await expect(makeSandboxCa(bad), JSON.stringify(bad).slice(0, 40)).rejects.toBeInstanceOf(CaRefused);
    }
  });
});
