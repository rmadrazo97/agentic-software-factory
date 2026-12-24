// Probe only: what a real microVM mounts, who uses envd's port from inside, what getcap says of errors.
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { create, kill, run, sh, templateByName } from './lib.mjs';

const ip = process.argv[2];
const t = await templateByName('asf-step');
const ca = Buffer.from((await makeSandboxCa(['no-read-host.invalid'])).caPem.trim()).toString('base64');
const vm = await create(t.templateID, ip);
const show = async (what, script, user = 'root') => {
  const r = await sh(vm.conn, script, user);
  console.log(`== ${what} (exit ${r.code})\n${r.out.trim()}`);
};
await show('mounts as built', 'findmnt -rno TARGET,FSTYPE,OPTIONS');
await show('who listens', 'ss -ltnp 2>/dev/null || cat /proc/net/tcp /proc/net/tcp6');
await show('getcap on a missing file, a folder, proc', 'getcap /nope; echo "exit $?"; getcap /proc/1/status; echo "exit $?"; getcap /dev/null; echo "exit $?"; getcap /sys/kernel/mm; echo "exit $?"');
const r = await run(vm.conn, 'root', LOCKDOWN_BIN, [ip, '40080', ca], 60_000);
console.log(`lockdown exit ${r.code} ${r.out.split('\n').filter((l) => l.includes('refused')).join(' ')}`);
await show('the rule for loopback', 'iptables -S OUTPUT; ip6tables -S OUTPUT');
const ask = 'for a in 127.0.0.1 "[::1]" 169.254.0.21; do printf "%s " "$a"; curl -g -s -m 2 -o /dev/null -w "%{http_code}\\n" "http://$a:49983/health"; done; true';
await show('envd from inside, the run user (000: no answer)', ask, 'asf');
await show('envd from inside, root', ask);
await show('another loopback port, the run user', 'python3 --version 2>&1; (exec 3<>/dev/tcp/127.0.0.1/111) && echo open', 'asf');
await show('packets the rule dropped after 30 s without us', 'iptables -Z OUTPUT; ip6tables -Z OUTPUT; sleep 30; iptables -nvxL OUTPUT | grep 49983; ip6tables -nvxL OUTPUT | grep 49983');
await kill(vm.id);
// Errors of getcap: a stand-in that says what the real one says of a file it may not read.
for (const [what, prep] of [
  ['getcap cannot read a file', `mv "$(command -v getcap)" /usr/sbin/getcap.real; printf '#!/bin/sh\necho "/usr/bin/x (Operation not permitted)" >&2\n' >/usr/sbin/getcap; chmod 755 /usr/sbin/getcap`],
  ['a file went away', `mv "$(command -v getcap)" /usr/sbin/getcap.real; printf '#!/bin/sh\necho "/usr/bin/x (No such file or directory)" >&2\n' >/usr/sbin/getcap; chmod 755 /usr/sbin/getcap`],
]) {
  const v = await create(t.templateID, ip);
  await sh(v.conn, prep);
  const q = await run(v.conn, 'root', LOCKDOWN_BIN, [ip, '40080', ca], 60_000);
  console.log(`caps, ${what}: lockdown exit ${q.code} ${q.out.split('\n').filter((l) => l.includes('refused')).join(' ')}`);
  await kill(v.id);
}
process.exit(0);
