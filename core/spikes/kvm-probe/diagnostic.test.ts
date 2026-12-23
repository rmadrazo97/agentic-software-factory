// Probe only, NOT a conformance run: the unmodified `sandboxContract` and `egressContract`, the
// product's `E2bSandbox` and `EnvoyRunner` as service.yaml configures them, and three things the
// shipped conformance test does not give: envd's address (`envdUrl`), the run user's processes read
// inside the microVMs (`listProcesses`), and a microVM's address on the host (`sandboxAddress`). And
// one mirror in the closed plan, because without one EnvoyRunner hands out an empty CA and the
// adapter refuses every create (`bad-proxy`).
import { readFileSync } from 'node:fs';
import {
  type E2bClient,
  E2bSandbox,
  type EnvdConn,
  e2bSandboxOptionsFromDeploy,
  HttpE2bClient,
  readApiKey,
} from '../../packages/sandbox-e2b/src/index.js';
import { egressContract, sandboxContract } from '../../packages/seams/src/contract/index.js';
import type { ProxyHandle } from '../../packages/seams/src/index.js';
import { loadServiceConfig } from '../../packages/service/src/config.js';
import { envoyRunnerFor } from '../../packages/service/src/wiring.js';
import { hostAddressOf } from './lib.mjs';

const config = await loadServiceConfig(process.env.ASF_CONFORMANCE_CONFIG as string);
const probes = JSON.parse(readFileSync(process.env.ASF_CONFORMANCE_PROBES as string, 'utf8'));
const deploy = config.deploy;
if (!deploy?.sandbox?.apiKeyPath || !deploy.proxy) throw new Error('config');

const conns = new Map<string, EnvdConn>();
const client: E2bClient = new HttpE2bClient({
  apiUrl: deploy.sandbox.e2bUrl,
  apiKey: await readApiKey(deploy.sandbox.apiKeyPath),
  envdUrl: () => 'http://127.0.0.1:3002',
});
const create = client.createSandbox.bind(client);
client.createSandbox = async (req) => {
  try {
    const c = await create(req);
    conns.set(c.sandboxID, { sandboxId: c.sandboxID, accessToken: c.envdAccessToken, domain: c.domain });
    return c;
  } catch (e) {
    const live = await client.listSandboxes({ asf: 'conformance' }).catch(() => []);
    console.log(
      `createSandbox failed: ${e?.name} status ${e?.status ?? '?'}; ${live.length} conformance sandboxes live`,
    );
    throw e;
  }
};
const options = e2bSandboxOptionsFromDeploy(deploy, { client, owner: 'conformance', lifetimeS: 600 });
if (!options) throw new Error('options');
const sandbox = new E2bSandbox(options);
const proxy = envoyRunnerFor(deploy.proxy);
const started: ProxyHandle[] = [];

/** Every process of every live microVM of this suite, read as root inside it. */
async function listProcesses(): Promise<string[]> {
  const out: string[] = [];
  for (const s of await client.listSandboxes({ asf: 'conformance' })) {
    const conn = conns.get(s.sandboxID);
    if (!conn) continue;
    let text = '';
    const spec = { cmd: '/bin/ps', args: ['-eo', 'args'], envs: {}, cwd: '/', user: 'root' as const };
    for await (const e of client.startProcess(conn, spec, AbortSignal.timeout(10_000)))
      if (e.type === 'stdout') text += e.data.toString();
    const lines = text.split('\n').filter(Boolean);
    if (!lines.some((l) => l.includes('envd'))) throw new Error('ps inside the microVM listed no envd');
    out.push(...lines);
  }
  return out;
}

egressContract('e2b + envoy (diagnostic)', async () => ({
  sandbox,
  proxy,
  boundary: 'real',
  probes,
  sandboxAddress: async (h) => {
    const host = hostAddressOf(h.id);
    if (!host) return null;
    console.log(`first microVM is ${host} on this host`);
    return { host, ports: [22, 49983] };
  },
  cleanup: async () => {
    for (const h of started) await proxy.stop(h).catch(() => undefined);
  },
}));

sandboxContract('e2b (diagnostic)', async () => ({
  sandbox,
  boundary: 'real',
  egressProbe: probes.egressProbe,
  listProcesses,
  createOpts: async () => {
    const h = await proxy.start(
      {
        runId: `diag-sb-${started.length + 1}`,
        sandbox: { mirrors: ['mirror.contract.example'], tunnels: [], open: false, inject: [] },
        seat: null,
      },
      {},
    );
    started.push(h);
    return { proxy: h.sandbox };
  },
}));
