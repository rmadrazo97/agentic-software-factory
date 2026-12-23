// Probe only: file capabilities under asf-lockdown, IPv6 at the host, a microVM with internet on.
import { spawn } from 'node:child_process';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { api, body, create, host, hostAddressOf, kill, now, run, sh, templateByName } from './lib.mjs';

const ip = process.argv[2];
const t = await templateByName('asf-step');
const ca = Buffer.from((await makeSandboxCa(['no-read-host.invalid'])).caPem.trim()).toString('base64');
const seen = 'find / -xdev -type f -exec getcap {} + 2>&1 | head -5';
for (const [what, before, after = seen] of [
  ['as built', 'true'],
  ['two files with a capability', 'cp /bin/cat /usr/bin/zcat1; cp /bin/cat "/usr/bin/z cat2"; setcap cap_setuid+ep /usr/bin/zcat1; setcap =ep "/usr/bin/z cat2"'],
  ['setcap does nothing', 'cp /bin/cat /usr/bin/zcat1; setcap cap_setuid+ep /usr/bin/zcat1; ln -sf /bin/true "$(command -v setcap)"'],
  ['no getcap', 'rm -f "$(command -v getcap)"'],
]) {
  const vm = await create(t.templateID, ip);
  const prep = await sh(vm.conn, `${before}; echo "caps before: $(${seen} | tr '\n' ';')"`);
  const t0 = now();
  const r = await run(vm.conn, 'root', LOCKDOWN_BIN, [ip, '40080', ca], 60_000);
  const ms = Math.round(now() - t0);
  const left = await sh(vm.conn, after);
  console.log(`caps, ${what}: ${prep.out.trim()} | lockdown exit ${r.code} in ${ms} ms | ${r.out.split('\n').filter((l) => l.includes('refused')).join(' ')} | after: ${left.out.trim().replaceAll('\n', ';') || 'none'}`);
  await kill(vm.id);
}

// IPv6: E2B gives none, so give one slot's link addresses by hand and try both ways.
const vm = await create(t.templateID, ip);
const [, , hi, lo] = hostAddressOf(vm.id).split('.').map(Number);
const slot = hi * 256 + lo;
const ns = `ip netns exec ns-${slot}`;
console.log(host(`${ns} ip -br link | tr '\n' ';'`));
const inner = host(`${ns} ip -4 route show default | awk '{print $5}'`);
host(`sysctl -qw net.ipv6.conf.e2b-${slot}.disable_ipv6=0; ${ns} sysctl -qw net.ipv6.conf.${inner}.disable_ipv6=0
ip -6 addr add fd77::1/64 dev e2b-${slot} nodad; ${ns} ip -6 addr add fd77::2/64 dev ${inner} nodad`);
const srv = `require('net').createServer(s=>s.end()).listen(8099,'::')`;
const kids = [spawn(process.execPath, ['-e', srv]), spawn('ip', ['netns', 'exec', `ns-${slot}`, process.execPath, '-e', srv])];
await new Promise((r) => setTimeout(r, 1500));
const v6 = (label) => {
  const c = (pre, to) => host(`${pre} timeout 3 bash -c 'exec 3<>/dev/tcp/${to}/8099' 2>/dev/null && echo OPEN || echo closed`);
  console.log(`IPv6, ${label}: from the slot to the host ${c(ns, 'fd77::1')}; from the host (root) to the slot ${c('', 'fd77::2')}`);
};
v6('with the table');
host('nft delete table inet asf_sandbox_guard');
v6('without it');
host(process.env.INSTALL_TABLES);
v6('with it again');
for (const k of kids) k.kill();
await kill(vm.id);

const b = body(t.templateID, ip);
const on = await api('POST', '/sandboxes', { ...b, allow_internet_access: true, network: { allowPublicTraffic: false } });
const conn = { sandboxId: on.json.sandboxID, accessToken: on.json.envdAccessToken, domain: null };
const got = await sh(conn, 'apt-get update 2>&1 | tail -1; apt-get install -y --no-install-recommends jq 2>&1 | tail -1; jq --version', 'root', 120_000);
console.log(`internet on: HTTP ${on.status}; ${got.out.trim().replaceAll('\n', ' | ')}`);
await kill(conn.sandboxId);
process.exit(0);
