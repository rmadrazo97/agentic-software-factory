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
console.log(`lockdown exit ${r.code}`);
await show('mounts after the lockdown', 'findmnt -rno TARGET,FSTYPE,OPTIONS | awk \'$3 !~ /(^|,)nosuid(,|$)/\'');
await show('the run user can mount or make namespaces', 'unshare -Urm true && echo userns; cat /proc/sys/user/max_user_namespaces /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null; ls -l /dev/fuse', 'asf');
const ask = 'for p in /health /metrics /envs "/files?path=/etc/hostname"; do printf "%s " "$p"; curl -s -m 3 -o /dev/null -w "%{http_code}\\n" "http://127.0.0.1:49983$p"; done';
await show('envd from inside, the run user', ask, 'asf');
await show('connections to envd over loopback in 20 s of idling', 'for i in $(seq 100); do ss -Htn state all "( dport = :49983 or sport = :49983 )" 2>/dev/null | grep 127.0.0 ; sleep 0.2; done | sort | uniq -c');
await show('the owner rule', `iptables -I OUTPUT 1 -o lo -p tcp --dport 49983 -m owner ! --uid-owner 0 -j REJECT --reject-with tcp-reset; echo "v4 $?"
ip6tables -I OUTPUT 1 -o lo -p tcp --dport 49983 -m owner ! --uid-owner 0 -j REJECT --reject-with tcp-reset; echo "v6 $?"`);
await show('envd from inside after it, the run user', ask, 'asf');
await show('envd from inside after it, root', ask);
await show('the address of its own interface, the run user', 'a=$(hostname -I | cut -d" " -f1); echo "$a"; timeout 3 bash -c "exec 3<>/dev/tcp/$a/49983" && echo open || echo closed; timeout 3 bash -c "exec 3<>/dev/tcp/::1/49983" && echo open6 || echo closed6', 'asf');
await kill(vm.id);
process.exit(0);
