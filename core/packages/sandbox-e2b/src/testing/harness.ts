// Shared test setup: a fake E2B server, an adapter on the real HTTP client pointed at it, and a
// stand-in for the run's proxy (a TCP echo server on 127.0.0.1: the adapter only configures the
// proxy, it never talks to it).
import { createServer, type Server } from 'node:net';
import type { ProxySpec, Sandbox } from '@asf/seams';
import { E2bSandbox, type E2bSandboxOptions } from '../adapter.js';
import { HttpE2bClient } from '../http-client.js';
import type { ContractCreateOpts } from '../proposed-contract.js';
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
 * What the proposed `SandboxContractEnv.createOpts` does: every `create` gets the run's proxy.
 * A plain wrapper; the adapter under test is unchanged.
 */
export function withCreateOpts(sb: Sandbox, opts: ContractCreateOpts): Sandbox {
  return {
    adapter: sb.adapter,
    delivers: () => sb.delivers(),
    create: async (runId, stepId, o) => sb.create(runId, stepId, { ...(await opts()), ...o }),
    putFiles: (h, tar, destRel) => sb.putFiles(h, tar, destRel),
    exec: (h, req) => sb.exec(h, req),
    getFiles: (h, what) => sb.getFiles(h, what),
    destroy: (h) => sb.destroy(h),
    list: (runId) => sb.list(runId),
  };
}
