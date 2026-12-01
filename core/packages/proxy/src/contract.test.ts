// The v0.6 suites on the reference proxy (V6-0 acceptance: "suites green on the fakes, the
// boundary group skipped"). `proxyContract` on `NodeProxy`; `egressContract` on `FakeSandbox` with
// `NodeProxy`: its policy group runs from inside the fake's processes through the proxy; its
// boundary group is skipped (FakeSandbox cannot close the network), never passed. No real
// network: the contract names resolve through a table and their addresses dial local upstreams.
// v0.7 (V7-4): the model group runs on both (`model: true`); the model host resolves to the HTTP
// upstream, which answers `POST /v1/messages` as a Messages API. The MCP group (`mcp: true`): the
// door forwards to the HTTP upstream on loopback.

import net from 'node:net';
import { type ContractUpstreams, egressContract, PROXY_CONTRACT_NAMES, proxyContract } from '@asf/seams/contract';
import { FakeSandbox } from '@asf/seams/fakes';
import { NodeProxy, type NodeProxyOptions } from './node-proxy.js';

const ECHO_IP = '93.184.216.34';
const HTTP_IP = '151.101.0.1';

function options(up: ContractUpstreams): NodeProxyOptions {
  const n = PROXY_CONTRACT_NAMES;
  const dns: Record<string, string[]> = {
    [n.tunnel]: [ECHO_IP],
    [n.seat]: [ECHO_IP],
    [n.unlisted]: [ECHO_IP],
    [n.mirror]: [HTTP_IP],
    [n.inject]: [HTTP_IP],
    [n.model]: [HTTP_IP],
    [n.privateName]: ['10.0.0.5'],
  };
  const ports: Record<string, number> = { [ECHO_IP]: up.echo.port, [HTTP_IP]: up.http.port };
  return {
    resolve: async (h) => {
      const a = dns[h];
      if (!a) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      return a;
    },
    // An address the table does not map dials a closed port, so it fails loudly.
    dial: (address) => net.connect({ host: '127.0.0.1', port: ports[address] ?? 1 }),
    upstreamTls: false,
    // v0.7 (inv-69): the MCP door forwards to the HTTP upstream (the plan's door port is its port).
    mcpUpstream: { address: '127.0.0.1' },
  };
}

proxyContract('NodeProxy', async (up) => {
  const proxy = new NodeProxy(options(up));
  return {
    proxy,
    readVia: 'absolute-form',
    model: true,
    mcp: true,
    crash: async (h) => proxy.crash(h),
    cleanup: async () => {
      for (const h of await proxy.list()) await proxy.stop(h);
    },
  };
});

// The same suite with TLS to read hosts ended by a per-run CA (`makeSandboxCa`, as EnvoyRunner
// does): the client trusts only `ProxyHandle.sandbox.caPem`.
proxyContract('NodeProxy (ended TLS, per-run CA)', async (up) => {
  const proxy = new NodeProxy({ ...options(up), endedTls: 'per-run' });
  return {
    proxy,
    readVia: 'ended-tls',
    model: true,
    mcp: true,
    crash: async (h) => proxy.crash(h),
    cleanup: async () => {
      for (const h of await proxy.list()) await proxy.stop(h);
    },
  };
});

egressContract('FakeSandbox with NodeProxy', async (up) => {
  const sandbox = new FakeSandbox();
  const proxy = new NodeProxy(options(up));
  return {
    sandbox,
    proxy,
    boundary: sandbox.boundary,
    cleanup: async () => {
      await sandbox.cleanup();
      for (const h of await proxy.list()) await proxy.stop(h);
    },
  };
});
