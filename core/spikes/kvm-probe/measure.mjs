// Probe only: the measurements phase 2 needs. node measure.mjs <template> <proxy ip> <candidate asf-lockdown>
import { readFileSync } from 'node:fs';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { create, hostAddressOf, host, kill, now, run, sh, templateByName } from './lib.mjs';

const [, , name, ip, candidate, old] = process.argv;
const t = await templateByName(name);
const ca = Buffer.from((await makeSandboxCa(['mirror.contract.example'])).caPem.trim()).toString('base64');
const P = 40080; // stands in for a run's Envoy port
const show = async (s, label, script, user = 'root', ms = 15_000) => {
  const t0 = now();
  const r = await sh(s.conn, script, user, ms).catch((e) => ({ code: null, out: e.message }));
  console.log(`-- ${label} [${user}] exit ${r.code} (${Math.round(now() - t0)} ms)\n${r.out.trim().slice(0, 3500)}`);
};
const withVm = async (title, f) => {
  console.log(`\n==== ${title}`);
  const s = await create(t.templateID, ip);
  try {
    await f(s);
  } catch (e) {
    console.log('failed:', e.message);
  } finally {
    await kill(s.id);
  }
};
const lock = async (s, label) => {
  const t0 = now();
  const r = await run(s.conn, 'root', LOCKDOWN_BIN, [ip, String(P), ca], 60_000).catch((e) => ({ code: null, out: e.message }));
  console.log(`-- ${label}: exit ${r.code}, ${Math.round(now() - t0)} ms ${r.out.trim().slice(-400)}`);
};
const install = (s, file = candidate) =>
  sh(s.conn, `echo ${readFileSync(file).toString('base64')} | base64 -d >${LOCKDOWN_BIN} && chmod 0700 ${LOCKDOWN_BIN}`);
const trip = (p) => `exec 3<>/dev/tcp/${ip}/${p} && echo ping >&3 && timeout 3 head -n1 <&3 || echo "no answer from ${p}"`;
const trips = (ports) => ports.map((p) => `( ${trip(p)} ) 2>&1 | tail -1 | sed "s/^/${p}: /"`).join('; ');

await withVm('the guest as E2B leaves it, before any lockdown', async (s) => {
  await show(s, 'files root runs or trusts', `ls -ld ${LOCKDOWN_BIN} /usr/local /usr/local/bin /usr/local/sbin /opt/asf /opt/asf/harness /opt/asf/harness/* /opt/asf/harness/*/claude /etc/claude-code /etc/claude-code/*; ls -l /usr/local/bin; id asf; id user`);
  await show(s, 'what the run user can write outside its home', `find / -xdev \\( -path '/home/asf' -o -type d -perm -1000 \\) -prune -o ! -type l \\( -writable -o -user asf \\) -print 2>/dev/null | head -40`, 'asf');
  await show(s, 'listeners', `awk '$4=="0A"{print FILENAME, $2, "uid", $8}' /proc/net/tcp /proc/net/tcp6; ps -eo user,args | grep -v '\\[' | head -40`);
  await show(s, 'file capabilities', 'command -v getcap && getcap -r / 2>/dev/null || echo "no getcap"');
  await show(s, 'envd without its token', `for p in process.Process/List; do curl -s -o /dev/null -m 5 -w "$p %{http_code}\\n" -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:49983/$p; done; curl -s -o /dev/null -m 5 -w "files %{http_code}\\n" 'http://127.0.0.1:49983/files?path=/etc/hostname&username=root'`, 'asf');
  await show(s, 'round trips before the lockdown', trips([P, 7470, 3000, 5008, 5018]), 'asf', 30_000);
  console.log('host sees:', host('tail -8 /tmp/fixture.log'), '| guest address', hostAddressOf(s.id));
});
await withVm('A: the lockdown as on main', async (s) => {
  await install(s, old);
  await lock(s, 'lockdown');
  await show(s, 'OUTPUT counters', 'iptables -nvxL OUTPUT', 'root', 40_000);
});
await withVm('B: the same, but connection tracking started by an earlier call', async (s) => {
  await install(s, old);
  await sh(s.conn, 'iptables -I INPUT -p tcp --dport 49983 -m conntrack --ctstate ESTABLISHED -j ACCEPT; echo on');
  await lock(s, 'lockdown');
  await show(s, 'OUTPUT counters', 'iptables -nvxL OUTPUT', 'root', 40_000);
});
await withVm('C: can root reached from the run user change the in-VM firewall (main)', async (s) => {
  await install(s, old);
  await lock(s, 'lockdown');
  await show(s, 'before', trips([P, 7470]), 'asf', 40_000);
  const to = '-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PreferredAuthentications=none -o LogLevel=ERROR root@127.0.0.1';
  await show(s, 'one OUTPUT rule added through a root login', `timeout 10 ssh ${to} 'id -u; iptables -I OUTPUT -p tcp -d ${ip} --dport 7470 -j ACCEPT && echo added' 2>&1 | tail -3`, 'asf', 20_000);
  await show(s, 'after', trips([P, 7470]), 'asf', 40_000);
});
for (let i = 1; i <= 3; i += 1)
  await withVm(`D${i}: the candidate lockdown`, async (s) => {
    await install(s);
    await lock(s, 'lockdown');
    if (i > 1) return;
    await show(s, 'after', `ls -ld ${LOCKDOWN_BIN} /usr/local/bin; pgrep -a sshd; iptables -S OUTPUT; systemctl is-system-running`);
    await show(s, 'round trips', trips([P, 7470]), 'asf', 40_000);
    await show(s, 'root login from the run user', `timeout 5 ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PreferredAuthentications=none root@127.0.0.1 id 2>&1 | tail -1`, 'asf');
  });
await withVm('E: the candidate with its steps timed', async (s) => {
  await install(s);
  await show(s, 'xtrace', `PS4='+\${EPOCHREALTIME} ' bash -x ${LOCKDOWN_BIN} ${ip} ${P} ${ca} 2>&1 | grep -E '^\\++[0-9.]+ (iptables -(I|F|P)|update-ca|systemctl|pkill|sed|find|setpriv|chmod|printf|bad|exit)' | cut -c1-110`, 'root', 60_000);
});
console.log('\n==== host table: only the Envoy port range on the proxy address');
host(`nft -f - <<'S'
table inet asf_probe {
  chain in { type filter hook prerouting priority -150; policy accept;
    ct state established,related accept
    ip saddr 10.11.0.0/16 ip daddr ${ip} tcp dport 32768-60999 accept
    ip saddr 10.11.0.0/16 ip daddr ${ip} counter drop
  }
}
S`);
await withVm('F: before the lockdown, with the host table', async (s) => {
  await show(s, 'round trips', trips([P, 7470, 3000, 5008]), 'asf', 40_000);
});
console.log(host('nft list table inet asf_probe; nft delete table inet asf_probe'));
process.exit(0);
