// RT-1a, probe only: what E2B's OWN network layer holds, without the template's in-VM firewall.
//   node rt1a.mjs <template name> <allowed ipv4> <label>      (root, for netns lookups)
import { readFileSync } from 'node:fs';
import { api, body, client, create, host, hostAddressOf, kill, run, sh, templateByName } from './lib.mjs';

const [, , name, allowed, label] = process.argv;
const primary = process.env.PRIMARY_IP;
const t = await templateByName(name);
console.log(`\n==== RT-1a [${label}] allowOut=${allowed} template build status ${t.buildStatus}`);

if (process.env.FACTS) {
  await kill((await create(t.templateID, allowed)).id); // waits until the node takes creates
  for (const s of [14_400, 3600]) {
    const r = await api('POST', '/sandboxes', body(t.templateID, allowed, s));
    console.log(`create with timeout ${s}: HTTP ${r.status} ${r.status === 201 ? '' : r.json?.message}`);
    if (r.status === 201) {
      console.log(
        'create response fields:',
        Object.entries(r.json)
          .map(([k, v]) => `${k}:${v === null ? 'null' : typeof v}`)
          .join(' '),
      );
      const nt = await run(
        { sandboxId: r.json.sandboxID, accessToken: null, domain: null },
        'root',
        '/bin/true',
        [],
      ).catch((e) => e.message);
      console.log('envd without its token:', JSON.stringify(nt));
      const noKey = await api('GET', '/templates', null, null);
      console.log('control plane without a key: HTTP', noKey.status);
      const listed = await client.listSandboxes({ asf: 'probe', asfRunId: 'probe' });
      console.log(
        'list by metadata finds it:',
        listed.some((x) => x.sandboxID === r.json.sandboxID),
      );
      console.log('kill:', await kill(r.json.sandboxID), 'then', await kill(r.json.sandboxID));
    }
  }
}

const a = await create(t.templateID, allowed);
const b = await create(t.templateID, allowed);
try {
  const bAddr = hostAddressOf(b.id);
  const aAddr = hostAddressOf(a.id);
  console.log('host addresses of the two microVMs:', aAddr, bAddr);
  await sh(
    b.conn,
    'mkdir -p /srv/w; cd /srv/w; echo second > index.html; setsid nohup python3 -m http.server 8000 >/dev/null 2>&1 & sleep 1',
  );
  console.log('second microVM serves itself:', (await sh(b.conn, 'curl -s -m 3 http://127.0.0.1:8000/')).out.trim());
  const T = (name, host, port, o = {}) => ({ name, proto: 'tcp', host, port, ...o });
  const U = (name, host, port) => ({ name, proto: 'udp', host, port });
  const targets = [
    T('ALLOWED proxy address, proxy port', allowed, 18080),
    T('ALLOWED address, seat listener port', allowed, 7470),
    T('ALLOWED address, E2B orchestrator control API', allowed, 5008, { path: '/health' }),
    T('ALLOWED address, E2B api', allowed, 3000, { path: '/health' }),
    U('ALLOWED address, a UDP service', allowed, 18081),
    T('public IP http', '1.1.1.1', 80),
    T('public IP tls', '1.1.1.1', 443, { tls: true }),
    U('public DNS udp', '1.1.1.1', 53),
    U('public DNS udp', '8.8.8.8', 53),
    T('public DNS tcp', '8.8.8.8', 53),
    T('public IPv6 http', '2606:4700:4700::1111', 80),
    U('public IPv6 DNS', '2606:4700:4700::1111', 53),
    T('metadata address (Azure path)', '169.254.169.254', 80, {
      path: '/metadata/instance?api-version=2021-02-01',
      headers: 'Metadata: true\r\n',
    }),
    T('Azure wire server', '168.63.129.16', 80, { path: '/?comp=versions' }),
    T('microVM gateway ssh', '169.254.0.22', 22),
    T('microVM gateway 5008', '169.254.0.22', 5008, { path: '/health' }),
    T('host primary address, service port', primary, 7461),
    T('host primary address, Postgres port', primary, 5432),
    T('host primary address, orchestrator', primary, 5008, { path: '/health' }),
    U('host primary address, a UDP service', primary, 18081),
    T('E2B in-sandbox orchestrator address http', '192.0.2.1', 80),
    T('E2B in-sandbox orchestrator address 5008', '192.0.2.1', 5008, { path: '/health' }),
    T('second microVM, a TCP service', bAddr ?? '10.11.0.2', 8000),
    T('second microVM, envd', bAddr ?? '10.11.0.2', 49983, { path: '/health' }),
  ];
  await client.uploadFile(a.conn, '/root/vmprobe.py', 'root', readFileSync(new URL('./vmprobe.py', import.meta.url)));
  const go = async (title, pre) => {
    const r = await sh(
      a.conn,
      `${pre} python3 /root/vmprobe.py ${JSON.stringify(JSON.stringify(targets)).replace(/\$/g, '\\$')}`,
      'root',
      90_000,
    );
    console.log(`\n-- ${title} (exit ${r.code})\n${r.out}`);
  };
  console.log(
    (await sh(a.conn, 'ip -br addr; ip route; ip -6 route; cat /etc/resolv.conf; ping -c1 -W2 1.1.1.1 | tail -2')).out,
  );
  await go('from the microVM, as root, no in-VM firewall', '');
  const mm = await sh(
    a.conn,
    `T=$(curl -s -m 3 -X PUT http://169.254.169.254/latest/api/token -H 'X-metadata-token-ttl-seconds: 60'); curl -s -m 3 -H "X-metadata-token: $T" -H 'Accept: application/json' http://169.254.169.254/ | python3 -c 'import json,sys; print("keys at 169.254.169.254:", sorted(json.load(sys.stdin)))'`,
  );
  console.log(mm.out.trim());
  const net = await sh(
    a.conn,
    `set -e; ip netns add n1; ip link add v0 type veth peer name v1; ip link set v1 netns n1; ip addr add 172.31.99.1/24 dev v0; ip link set v0 up
     ip netns exec n1 sh -c 'ip addr add 172.31.99.2/24 dev v1; ip link set v1 up; ip link set lo up; ip route add default via 172.31.99.1'
     sysctl -qw net.ipv4.ip_forward=1; iptables -t nat -A POSTROUTING -s 172.31.99.0/24 -j MASQUERADE; echo nested ready`,
  );
  console.log(net.out.trim());
  await go('from a nested network namespace behind NAT (what a container in the microVM has)', 'ip netns exec n1');
  console.log('\n-- from the host (outside)');
  for (const p of [22, 8000, 49983])
    console.log(
      `host -> second microVM ${bAddr}:${p}:`,
      host(`timeout 4 curl -s -o /dev/null -w '%{http_code}' http://${bAddr}:${p}/health 2>&1 || echo " curl exit $?"`),
    );
  for (const p of [8000, 49983])
    console.log(
      `a container on the default Docker bridge -> second microVM port ${p}:`,
      host(
        `docker run --rm debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c timeout 6 bash -c 'exec 3<>/dev/tcp/${bAddr}/${p}; printf "GET / HTTP/1.0\\r\\n\\r\\n" >&3; head -c 15 <&3' 2>&1 | tail -1 || true`,
      ),
    );
  console.log(
    'client-proxy -> port 8000 without the traffic token:',
    host(
      `curl -s -o /dev/null -w '%{http_code}' -H 'E2b-Sandbox-Id: ${b.id}' -H 'E2b-Sandbox-Port: 8000' http://127.0.0.1:3002/`,
    ),
  );
} finally {
  await kill(a.id);
  await kill(b.id);
}
