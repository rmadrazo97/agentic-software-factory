// Probe only: proves each fix on real microVMs. node measure2.mjs <listenHost> <service.yaml>
import { readFileSync } from 'node:fs';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { createE2bSandbox, E2bSandbox, LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { api, body, client, create, host, kill, now, run, sh, templateByName } from './lib.mjs';

const [, , ip, configPath] = process.argv;
const { deploy } = JSON.parse(readFileSync(configPath, 'utf8'));
const t = await templateByName('asf-step');
const caPem = (await makeSandboxCa(['no-read-host.invalid'])).caPem;
const ca = Buffer.from(caPem.trim()).toString('base64');
const P = 40080;
const result = (label, ok, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${more ? `: ${more}` : ''}`);
const show = async (s, label, script, user = 'root', ms = 40_000) => {
  const t0 = now();
  const r = await sh(s.conn, script, user, ms).catch((e) => ({ code: null, out: e.message }));
  console.log(`-- ${label} [${user}] exit ${r.code} (${Math.round(now() - t0)} ms)\n${r.out.trim().slice(0, 3000)}`);
  return r;
};
const withVm = async (title, f) => {
  console.log(`\n==== ${title}`);
  const s = await create(t.templateID, ip);
  try {
    await f(s);
  } catch (e) {
    console.log('FAIL', title, e.message);
  } finally {
    await kill(s.id);
  }
};
const lock = (s) => run(s.conn, 'root', LOCKDOWN_BIN, [ip, String(P), ca], 60_000);
const trip = (a, p) =>
  `r=$(timeout 4 bash -c 'exec 3<>/dev/tcp/${a}/${p} && echo ping >&3 && head -n1 <&3' 2>/dev/null); echo "${a}:${p} \${r:-no answer}"`;
const trips = (list) => list.map(([a, p]) => trip(a, p)).join('; ');
// The template's own check, without its repairs: what it says of the VM as it stands.
const checkOnly = `sed -n '/^# The check reads/,$p' ${LOCKDOWN_BIN} | sed '1i set -euo pipefail; self=${LOCKDOWN_BIN}' >/root/check.sh; bash /root/check.sh`;

await withVm('E2B’s own state, as the check reads it (must refuse)', async (s) => {
  const r = await show(s, 'check only', checkOnly);
  result('an unhardened microVM is refused', r.code === 4);
  await show(s, 'before the lockdown, host table installed', trips([[ip, P], [ip, 7470], [ip, 3000], [ip, 3002], [ip, 5008], [ip, 5432]]), 'asf');
});
await withVm('after the lockdown', async (s) => {
  const t0 = now();
  const r = await lock(s);
  result('lockdown', r.code === 0, `exit ${r.code}, ${Math.round(now() - t0)} ms ${r.out.replaceAll('tracking\n', '')}`);
  await show(s, 'files', `stat -c '%U:%G %a %n' ${LOCKDOWN_BIN} /usr/local /usr/local/bin /usr/bin/envd /etc/inittab /code /etc/claude-code /etc/claude-code/managed-settings.json /opt/asf/harness/*/claude /opt/asf/harness/*`);
  await show(s, 'round trips', trips([[ip, P], [ip, 7470], [ip, 3000], ['1.1.1.1', 80]]), 'asf');
  const login = await show(s, 'root login over loopback', 'timeout 5 ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PreferredAuthentications=none,password -o BatchMode=yes root@127.0.0.1 id 2>&1 | tail -1; su -c id root </dev/null 2>&1 | tail -1; sudo -n id 2>&1 | tail -1', 'asf');
  result('no root login', !login.out.includes('uid=0'));
  const token = s.conn.accessToken;
  const seen = await sh(s.conn, `read -r t; for d in /run /etc /var /home /tmp /usr/local; do grep -rIlF -- "$t" $d 2>/dev/null; done; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | grep -cF -- "$t"`.replace('read -r t', `t=$(printf %s ${Buffer.from(token).toString('base64')} | base64 -d)`), 'asf').catch((e) => ({ out: e.message }));
  // The shell that asks holds the token itself, in its arguments only.
  result('envd’s token is in no file or environment the run user can read', seen.out.trim() === '0', seen.out.trim() === '0' ? '' : 'found (not printed)');
  // Each weakness put back alone: the check must name it.
  for (const [what, undo, says] of [
    ['the lockdown script 0777', `chmod 0777 ${LOCKDOWN_BIN}`, 'root'],
    ['managed settings writable', 'chmod 0666 /etc/claude-code/managed-settings.json', 'run user can write'],
    ['the harness owned by the run user', 'chown asf /opt/asf/harness/*/claude', 'not owned by root'],
    ['envd writable', 'chmod 0777 /usr/bin/envd', 'run user can write'],
    ['an empty root password', 'passwd -d root', 'usable password'],
    ['sudo without a password', "echo 'user ALL=(ALL:ALL) NOPASSWD: ALL' >/etc/sudoers", 'sudo is configured'],
    ['a setuid file', 'chmod u+s /usr/bin/id', 'setuid'],
    ['sshd', 'systemctl unmask ssh.socket ssh.service; systemctl start ssh.socket || systemctl start ssh.service', 'port 22 listens'],
  ]) {
    await sh(s.conn, `${undo} >/dev/null 2>&1`);
    const c = await sh(s.conn, checkOnly);
    result(`refuses ${what}`, c.code === 4 && c.out.includes(says), c.out.trim().replaceAll('\n', ' | ').slice(0, 200));
    if (what.startsWith('the harness')) {
      // Refused, not repaired: a harness root does not own is a wrong template.
      const r2 = await lock(s);
      result('the lockdown itself refuses that harness', r2.code === 4);
      await sh(s.conn, 'chown root /opt/asf/harness/*/claude');
    }
    const again = await lock(s);
    if (again.code !== 0) result(`the lockdown repairs ${what}`, false, again.out.slice(-200));
  }
});

console.log('\n==== the product adapter, as service.yaml configures it');
const proxy = (a = ip, p = P) => ({ proxy: { url: `http://${a}:${p}`, caPem } });
const sb = await createE2bSandbox(deploy, { owner: 'conformance' });
const times = [];
for (let i = 0; i < 6; i += 1) {
  const t0 = now();
  const h = await sb.create('probe-run', `time-${i}`, proxy());
  times.push(Math.round(now() - t0));
  await sb.destroy(h);
}
console.log('create, ms:', times.join(' '));
const refused = (p) => p.then(() => 'created', (e) => (e.refusals ? e.refusals.map((r) => r.rule).join() : `${e.name} ${e.message}`));
const own = (o) =>
  new E2bSandbox({ client, templateId: t.templateID, templateDigest: t.buildID, seatPort: 7470, owner: 'conformance', ...o });
const left = async () => (await client.listSandboxes({ asf: 'conformance' })).length;
let r = await refused(own({ lifetimeS: 5 * 3600 }).create('probe-run', 'life', proxy()));
result('a lifetime over E2B’s limit', r === 'e2b-lifetime-limit', r);
r = await refused(own({}).create('probe-run', 'far', proxy('10.0.0.2', 5432)));
result('a private proxy address E2B was not told of', r === 'e2b-proxy-unreachable', r);
result('nothing left', (await left()) === 0, String(await left()));

console.log('\n==== no room: fill the host, free one place while the adapter waits');
const held = [];
let status = 0;
while (held.length < 40) {
  const a = await api('POST', '/sandboxes', body(t.templateID, ip, 900));
  status = a.status;
  if (a.status !== 201) {
    console.log(`the host takes ${held.length}, then HTTP ${a.status} ${String(a.json?.message ?? '').slice(0, 160)}`);
    break;
  }
  held.push(a.json.sandboxID);
}
if (status === 503) {
  let t0 = now();
  r = await refused(own({ capacityWaitMs: 5_000 }).create('probe-run', 'full', proxy()));
  result('stays full: gives up in time, nothing left', r.startsWith('SandboxError') && (await left()) === 0, `${r}, ${Math.round(now() - t0)} ms, ${await left()} left`);
  t0 = now();
  setTimeout(() => void Promise.all(held.splice(0, 3).map(kill)), 4_000);
  const h = await sb.create('probe-run', 'waits', proxy()).catch((e) => e);
  result('a place is freed: created, one microVM', Boolean(h.id) && (await left()) === 1, `${h.id ? 'created' : h.message}, ${Math.round(now() - t0)} ms, ${await left()} live`);
  if (h.id) await sb.destroy(h);
}
await Promise.all(held.map(kill));
console.log(host('nft list table inet asf_sandbox_in; free -m | sed -n 2p'));
process.exit(0);
