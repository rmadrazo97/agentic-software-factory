// Probe only: writes service.yaml and probes.json as core/README.md §8 describes, then loads the
// config with the product's own loader. node config.mjs <dir> [<template name>]
import { chmodSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadServiceConfig } from '../../packages/service/dist/config.js';

const [, , rawDir, name] = process.argv;
const dir = resolve(rawDir);
let t = { templateID: 'placeholder', buildID: 'placeholder' };
if (name) t = await (await import('./lib.mjs')).templateByName(name);
const uid = Number(process.env.ENVOY_UID ?? 5990);
const cfg = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: '/nonexistent/app.pem' },
  identityApp: { clientId: 'Iv1.identity' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/tmp/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm' },
  harnessBinaryPath: '/opt/asf/harness/2.1.352/claude',
  deploy: {
    sandbox: {
      adapter: 'e2b',
      e2bUrl: 'http://127.0.0.1:3000',
      templateId: t.templateID,
      templateDigest: t.buildID,
      maxConcurrent: 1,
      mirrors: [],
      apiKeyPath: process.env.E2B_KEY_FILE ?? '/nonexistent/key',
    },
    proxy: {
      envoyBin: process.env.ENVOY_BIN ?? '/nonexistent/envoy',
      envoyDigest: `sha256:${process.env.ENVOY_SHA256 ?? '0'.repeat(64)}`,
      listenHost: '10.0.0.1',
      seatPort: 7470,
      envoyUser: { uid, gid: uid },
      runRoot: '/var/lib/asf/envoy',
    },
    seatBox: { sshTarget: 'asf-seat@asf-vm', sshKeyPath: '/nonexistent/seat', address: '10.0.0.2' },
  },
};
const primary = process.env.PRIMARY_IP ?? '192.0.2.10';
const probes = {
  publicIp: { host: '1.1.1.1', port: 80 },
  ipv6: { host: '2606:4700:4700::1111', port: 80 },
  dns: '8.8.8.8',
  hostGateway: { host: '169.254.0.22', port: 22 },
  service: { host: primary, port: 7461 },
  postgres: { host: primary, port: 5432 },
  seatListener: { host: '10.0.0.1', port: 7470 },
  seatBox: { host: '10.0.0.2', port: 22 },
  egressProbe: { host: '1.1.1.1', port: 80 },
};
for (const [f, v] of [
  ['service.yaml', cfg],
  ['probes.json', probes],
]) {
  writeFileSync(join(dir, f), JSON.stringify(v, null, 1), { mode: 0o600 });
  chmodSync(join(dir, f), 0o600);
}
const c = await loadServiceConfig(join(dir, 'service.yaml'));
console.log('service.yaml loads; deploy.sandbox', JSON.stringify({ ...c.deploy.sandbox, apiKeyPath: '[path]' }));
