// Probe only: attribute the lockdown cost on ONE microVM. node cost.mjs <template name> <proxy ip>
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { E2bSandbox } from '../../packages/sandbox-e2b/dist/index.js';
import { client, create, kill, now, sh, templateByName } from './lib.mjs';

const [, , name, ip] = process.argv;
const t = await templateByName(name);
const ca = await makeSandboxCa(['mirror.contract.example']);
const s = await create(t.templateID, ip);
try {
  const r = await sh(
    s.conn,
    `printf '%s' ${JSON.stringify(Buffer.from(ca.caPem.trim()).toString('base64'))} | base64 -d >/usr/local/share/ca-certificates/asf-timing.crt
     S=$(date +%s%N); update-ca-certificates >/dev/null 2>&1; echo "update-ca-certificates $(( ($(date +%s%N)-S)/1000000 )) ms, $(ls /etc/ssl/certs/*.pem 2>/dev/null | wc -l) system certs"
     S=$(date +%s%N); for x in iptables ip6tables; do $x -S >/dev/null; done; echo "iptables backend read $(( ($(date +%s%N)-S)/1000000 )) ms ($(iptables --version 2>&1))"`,
    'root',
  );
  console.log(r.out.trim());
} finally {
  await kill(s.id);
}
const adapter = new E2bSandbox({
  client,
  templateId: t.templateID,
  templateDigest: t.buildID,
  seatPort: 7470,
  lifetimeS: 3600,
  owner: 'conformance',
});
for (let i = 0; i < 3; i += 1) {
  const t0 = now();
  const h = await adapter.create('cost-run', `cost-step-${i}`, {
    proxy: { url: `http://${ip}:18080`, caPem: ca.caPem },
  });
  const made = now() - t0;
  await adapter.destroy(h);
  console.log(`product adapter create (API + lockdown + in-VM probe + mkdir): ${Math.round(made)} ms`);
}
process.exit(0);
