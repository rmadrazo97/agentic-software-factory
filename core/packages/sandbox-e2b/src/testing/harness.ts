// Shared test setup: a fake E2B server, an adapter on the real HTTP client pointed at it, and a
// stand-in for the run's proxy (a TCP echo server on 127.0.0.1: the adapter only configures the
// proxy, it never talks to it). `egressContract` gets the reference proxy (`contractProxy`).
import { connect, createServer, type Server } from 'node:net';
import { NodeProxy } from '@asf/proxy/testing';
import type { ProxyHandle, Proxy as ProxySeam, ProxySpec } from '@asf/seams';
import { type ContractUpstreams, PROXY_CONTRACT_NAMES } from '@asf/seams/contract';
import { E2bSandbox, type E2bSandboxOptions } from '../adapter.js';
import { HttpE2bClient } from '../http-client.js';
import { type FakeE2bOptions, FakeE2bServer } from './fake-e2b-server.js';

/** A throwaway CA certificate (EC P-256, `CA:TRUE`); its key was discarded at generation. */
export const TEST_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIBjzCCATWgAwIBAgIUYXyX6+/QApRGweznJUiNlsHvhRAwCgYIKoZIzj0EAwIw
HDEaMBgGA1UEAwwRYXNmIHRlc3QgcHJveHkgQ0EwIBcNMjYxMjAxMDIyMTE0WhgP
MjEyNjExMDcwMjIxMTRaMBwxGjAYBgNVBAMMEWFzZiB0ZXN0IHByb3h5IENBMFkw
EwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEF7rMhHhNZRIBXdzAGUbdUdvk8rrdTi1D
scpwFgHucQSgB6ijLTREfD8KQV6WX4qTBRv12W9+VwPSTPpKLFnNAKNTMFEwHQYD
VR0OBBYEFN+7oWDxDX+4RTf5GjIW7wfD1tB1MB8GA1UdIwQYMBaAFN+7oWDxDX+4
RTf5GjIW7wfD1tB1MA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIh
AMUuDOdJG5P6adzDeDVPtseNELqQ2FfWdUnj2xD6fprOAiAmPswLhluNS+e+XBa4
BeHTWrhrSHeQ7sBXkNLp2Uyc4A==
-----END CERTIFICATE-----
`;

/** A certificate that is not a CA (`CA:FALSE`). */
export const TEST_LEAF_PEM = `-----BEGIN CERTIFICATE-----
MIIBejCCASCgAwIBAgIUHpxI2Uj2mlmPlqC1lXBEVI2I3QYwCgYIKoZIzj0EAwIw
EzERMA8GA1UEAwwIbm90IGEgY2EwIBcNMjYxMjAxMDIyMTE0WhgPMjEyNjExMDcw
MjIxMTRaMBMxETAPBgNVBAMMCG5vdCBhIGNhMFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAEOc24YVNbjByNTRXSHw3Ux+9qpyH4Hytaekziab8z73ddtHpsyaPZXNMF
/6ifxH67BXwpE8PGQPOqQDlCZkHqBKNQME4wHQYDVR0OBBYEFPHG5MIrR56Abfr4
5qlYMFfz1ezUMB8GA1UdIwQYMBaAFPHG5MIrR56Abfr45qlYMFfz1ezUMAwGA1Ud
EwEB/wQCMAAwCgYIKoZIzj0EAwIDSAAwRQIhAJey98YjXRhnR90wJDCfGw277FDQ
qAlHsk9EqJeyXsdkAiAW3DEqnrTZsjSBdXw2eVeF8UGPxOcAkBospe5ZSs3JlQ==
-----END CERTIFICATE-----
`;

export const TEST_TEMPLATE = { templateID: 'asf-step', buildID: 'b-0123456789abcdef', aliases: ['asf-step-v1'] };
export const TEST_API_KEY = 'e2b_fake_api_key_9c41d7e0a3f2b6c8';

/** A TCP echo server: the proxy's sandbox listener for these tests. */
export async function startEcho(): Promise<{ port: number; server: Server; spec: ProxySpec }> {
  const server = createServer((s) => {
    s.on('error', () => {});
    s.pipe(s);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  return { port, server, spec: { url: `http://127.0.0.1:${port}`, caPem: TEST_CA_PEM } };
}

/** A loopback port nothing listens on (bound, then released). */
async function closedPort(): Promise<number> {
  const { port, server } = await startEcho();
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

export interface Rig {
  fake: FakeE2bServer;
  adapter: E2bSandbox;
  proxy: ProxySpec;
  close: () => Promise<void>;
}

export async function startRig(
  o: { fake?: FakeE2bOptions; adapter?: Partial<E2bSandboxOptions>; requestTimeoutMs?: number } = {},
): Promise<Rig> {
  const fake = await new FakeE2bServer({ apiKey: TEST_API_KEY, templates: [TEST_TEMPLATE], ...o.fake }).start();
  const echo = await startEcho();
  const outside = await startEcho();
  const client = new HttpE2bClient({
    apiUrl: fake.url,
    apiKey: TEST_API_KEY,
    envdUrl: () => fake.url,
    requestTimeoutMs: o.requestTimeoutMs ?? 30_000,
  });
  const adapter = new E2bSandbox({
    client,
    templateId: TEST_TEMPLATE.templateID,
    templateDigest: TEST_TEMPLATE.buildID,
    checkKvm: async () => true,
    // The fake VM's network is closed; probe a local port too, which only an open network reaches.
    probes: [{ host: '127.0.0.1', port: outside.port }],
    // A network left open is the test machine's own: its services on the default host ports (a CI
    // job's Postgres on 5432, an sshd on 22) and its gateway answer too. Probe one port known to be
    // closed there instead, so `outside` is the one destination an open network reaches.
    ...(o.fake?.leaveNetworkOpen ? { hostProbePorts: [await closedPort()] } : {}),
    ...o.adapter,
  });
  return {
    fake,
    adapter,
    proxy: echo.spec,
    close: async () => {
      await fake.close();
      await new Promise<void>((r) => echo.server.close(() => r()));
      await new Promise<void>((r) => outside.server.close(() => r()));
    },
  };
}

/**
 * The run's proxy for `egressContract`: the reference `NodeProxy` with the contract names mapped
 * to the suite's local upstreams (as `@asf/proxy`'s own contract test does). No real network.
 */
export function contractProxy(up: ContractUpstreams): ProxySeam {
  const n = PROXY_CONTRACT_NAMES;
  const ECHO_IP = '93.184.216.34';
  const HTTP_IP = '151.101.0.1';
  const dns: Record<string, string[]> = {
    [n.tunnel]: [ECHO_IP],
    [n.seat]: [ECHO_IP],
    [n.unlisted]: [ECHO_IP],
    [n.mirror]: [HTTP_IP],
    [n.inject]: [HTTP_IP],
    [n.privateName]: ['10.0.0.5'],
  };
  const ports: Record<string, number> = { [ECHO_IP]: up.echo.port, [HTTP_IP]: up.http.port };
  const proxy = new NodeProxy({
    resolve: async (h) => {
      const a = dns[h];
      if (!a) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      return a;
    },
    // An address the table does not map dials a closed port, so it fails loudly.
    dial: (address) => connect({ host: '127.0.0.1', port: ports[address] ?? 1 }),
    upstreamTls: false,
  });
  return withSandboxCa(proxy, TEST_CA_PEM);
}

/**
 * `NodeProxy` without ended TLS hands out an empty CA, which this adapter refuses (`bad-proxy`):
 * the sandbox listener's spec gets the test CA instead (installed in the VM, never used, as the
 * policy cases tunnel with `CONNECT`).
 */
export function withSandboxCa(proxy: ProxySeam, caPem: string): ProxySeam {
  const fix = (h: ProxyHandle): ProxyHandle => (h.sandbox.caPem ? h : { ...h, sandbox: { ...h.sandbox, caPem } });
  return {
    adapter: proxy.adapter,
    start: async (plan, secrets) => fix(await proxy.start(plan, secrets)),
    stop: (h) => proxy.stop(h),
    list: async (runId) => (await proxy.list(runId)).map(fix),
    onExit: (h, cb) => proxy.onExit(h, cb),
    denials: (h) => proxy.denials(h),
  };
}
