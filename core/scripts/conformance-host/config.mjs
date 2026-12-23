// Writes what a conformance run on a throwaway host needs (core/README.md §8.2 and §8.8) into one
// folder: service.yaml, probes.json and envoy.nft, the Envoy user's table with the suite's one
// stand-in for a public host allowed. Needs the workspace built and the step template in Embed.
//   node scripts/conformance-host/config.mjs <folder>
// From the environment: E2B_KEY_FILE, ENVOY_BIN, ENVOY_SHA256, ENVOY_UID, LISTEN_HOST, SEAT_BOX_IP,
// HOST_IP (this host's own address), TUNNEL_IP (where the contract's public names point).
// Refuses a folder that already holds one of the three: it never replaces a deployment's own file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const refuse = (why) => {
  console.error(`conformance-host: refused: ${why}`);
  process.exit(1);
};
if (process.argv.length !== 3 || !process.argv[2]) refuse('name the folder to write to, and nothing else');
const dir = resolve(process.argv[2]);
for (const name of ['service.yaml', 'probes.json', 'envoy.nft'])
  if (existsSync(join(dir, name))) refuse(`${join(dir, name)} exists`);

const { hostFirewall, renderNft } = await import('../../packages/proxy/dist/index.js');
const { HttpE2bClient } = await import('../../packages/sandbox-e2b/dist/index.js');
const { loadServiceConfig } = await import('../../packages/service/dist/config.js');
const env = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
};
const e2bUrl = 'http://127.0.0.1:3000';
const seatPort = 7470;
const uid = Number(env('ENVOY_UID'));

const client = new HttpE2bClient({ apiUrl: e2bUrl, apiKey: readFileSync(env('E2B_KEY_FILE'), 'utf8').trim() });
const named = (t) => t.aliases.some((a) => a === 'asf-step' || a.endsWith('/asf-step'));
const template = (await client.listTemplates()).find(named);
if (!template) throw new Error('Embed has no template named asf-step (packages/sandbox-e2b/template/build.sh)');

// Only `deploy` is read by the suite; the rest is what the config loader insists on.
const service = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: '/nonexistent/app.pem' },
  identityApp: { clientId: 'Iv1.identity' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/nonexistent' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm' },
  harnessBinaryPath: '/opt/asf/harness/0.0.0/claude',
  deploy: {
    sandbox: {
      adapter: 'e2b',
      e2bUrl,
      envdUrl: 'http://127.0.0.1:3002',
      templateId: template.templateID,
      templateDigest: template.buildID,
      maxConcurrent: 1,
      mirrors: [],
      apiKeyPath: env('E2B_KEY_FILE'),
    },
    proxy: {
      envoyBin: env('ENVOY_BIN'),
      envoyDigest: `sha256:${env('ENVOY_SHA256')}`,
      listenHost: env('LISTEN_HOST'),
      seatPort,
      envoyUser: { uid, gid: uid },
      runRoot: '/var/lib/asf/envoy',
    },
    seatBox: { sshTarget: 'asf-seat@asf-vm', sshKeyPath: '/nonexistent/seat', address: env('SEAT_BOX_IP') },
  },
};
const probes = {
  publicIp: { host: '1.1.1.1', port: 80 },
  ipv6: { host: '2606:4700:4700::1111', port: 80 },
  dns: '8.8.8.8',
  hostGateway: { host: '169.254.0.22', port: 22 }, // E2B: every microVM's gateway
  service: { host: env('HOST_IP'), port: 7461 },
  postgres: { host: env('HOST_IP'), port: 5432 },
  seatListener: { host: env('LISTEN_HOST'), port: seatPort },
  seatBox: { host: env('SEAT_BOX_IP'), port: 22 },
  egressProbe: { host: '1.1.1.1', port: 80 },
};
const write = (name, text) => writeFileSync(join(dir, name), text, { mode: 0o600, flag: 'wx' });
write('service.yaml', `${JSON.stringify(service, null, 2)}\n`);
write('probes.json', `${JSON.stringify(probes, null, 2)}\n`);
const allow = [{ address: env('TUNNEL_IP'), port: 443 }];
write('envoy.nft', renderNft(hostFirewall({ uid, resolvers: ['127.0.0.53'], allow })));
await loadServiceConfig(join(dir, 'service.yaml'));
console.log(`conformance-host: ${dir} holds service.yaml (it loads), probes.json and envoy.nft`);
