// Probe only: the step template from inside. Times the adapter's own create, then replays the
// lockdown by hand to see what the adapter's fixed-text errors hide, then asks whether the run user
// can undo the in-VM firewall. node inner.mjs <template name> <proxy ip>

import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { E2bSandbox, LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { client, create, kill, now, sh, templateByName } from './lib.mjs';

const [, , name, ip] = process.argv;
const t = await templateByName(name);
const ca = await makeSandboxCa(['mirror.contract.example']);
const s = await create(t.templateID, ip);
const show = async (label, script, user = 'root', ms = 15_000) => {
  const t0 = now();
  const r = await sh(s.conn, script, user, ms).catch((e) => ({ code: null, out: e.message }));
  console.log(`-- ${label} [${user}] exit ${r.code} (${Math.round(now() - t0)} ms)\n${r.out.trim().slice(0, 3000)}`);
};
try {
  await show(
    'template',
    `ls -l ${LOCKDOWN_BIN}; ls -ld /usr/local/sbin /usr/local/bin /opt/asf; ls -l /opt/asf/harness/*/claude; id asf; id user; grep -E '^(root|asf|user):' /etc/shadow | sed -E 's/^([a-z]+):([^:]?)[^:]*:.*/\\1: password field starts "\\2"/'`,
  );
  await show(
    'setuid files',
    'find / -xdev -type f \\( -perm -4000 -o -perm -2000 \\) 2>/dev/null | head; echo "sshd:"; pgrep -a sshd; ls -l /etc/resolv.conf',
  );
  await show(
    'what the ~28s lockdown spends: update-ca-certificates vs the firewall',
    `cp /usr/local/share/ca-certificates/*.crt /tmp/t.crt 2>/dev/null; printf '%s' ${JSON.stringify(Buffer.from(ca.caPem.trim()).toString('base64'))} | base64 -d >/usr/local/share/ca-certificates/asf-timing.crt
     S=$(date +%s%N); update-ca-certificates >/dev/null 2>&1; echo "update-ca-certificates $(( ($(date +%s%N)-S)/1000000 )) ms, $(ls /etc/ssl/certs/*.pem 2>/dev/null | wc -l) system certs"
     S=$(date +%s%N); iptables -S >/dev/null; ip6tables -S >/dev/null; echo "iptables backend $(( ($(date +%s%N)-S)/1000000 )) ms ($(iptables --version))"`,
  );
  const b64 = Buffer.from(ca.caPem.trim()).toString('base64');
  await show('asf-lockdown', `${LOCKDOWN_BIN} ${ip} 18080 ${b64}; echo "exit $?"; iptables -S; ip6tables -S`);
  await show('proxy port', `curl -s -m 5 http://${ip}:18080/ -o /dev/null -w '%{http_code}\\n'`, 'asf');
  const beside = `for p in 7470 7461; do curl -s -m 5 http://${ip}:$p/ -o /dev/null -w "$p %{http_code}\\n"; done`;
  await show('other ports on the proxy address', beside, 'asf');
  await show('run user: su, sudo', 'su -c id root </dev/null; sudo -n id; echo done', 'asf');
  await show(
    'run user: ssh to root on loopback',
    'ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=no -o NumberOfPasswordPrompts=0 -o PreferredAuthentications=none,password root@127.0.0.1 id 2>&1 | tail -3',
    'asf',
  );
  await show(
    'run user: flush the firewall through it',
    "ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PreferredAuthentications=none -o LogLevel=ERROR root@127.0.0.1 'iptables -P OUTPUT ACCEPT; iptables -F; iptables -S' 2>&1 | tail -5",
    'asf',
  );
  await show('other ports on the proxy address, after', beside, 'asf', 8_000);
} finally {
  await kill(s.id);
}

console.log('\n-- the product adapter with envdUrl set: create = API create + lockdown + in-VM probe + mkdir');
const sb = new E2bSandbox({
  client,
  templateId: t.templateID,
  templateDigest: t.buildID,
  seatPort: 7470,
  lifetimeS: 3600,
  owner: 'conformance',
});
for (let i = 0; i < 5; i += 1) {
  const t0 = now();
  try {
    const h = await sb.create('probe-run', `probe-step-${i}`, {
      proxy: { url: `http://${ip}:18080`, caPem: ca.caPem },
    });
    const t1 = now();
    await sb.destroy(h);
    console.log(`create ${Math.round(t1 - t0)} ms, destroy ${Math.round(now() - t1)} ms`);
  } catch (e) {
    console.log(
      `create failed after ${Math.round(now() - t0)} ms: ${e.name}: ${e.message} ${JSON.stringify(e.refusals ?? '')}`,
    );
  }
}
