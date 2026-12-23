// Probe only: reach.sh from every vantage point, without and with the candidate rule, then E2B under it.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { createE2bSandbox, LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
import { create, host, hostAddressOf, kill, now, run, sh, templateByName } from './lib.mjs';

const [, , ip, configPath] = process.argv;
const here = new URL('.', import.meta.url).pathname;
const { deploy } = JSON.parse(readFileSync(configPath, 'utf8'));
const t = await templateByName('asf-step');
const caPem = (await makeSandboxCa(['no-read-host.invalid'])).caPem;
const ca = Buffer.from(caPem.trim()).toString('base64');
const reach = (args, env = {}) => {
  const r = spawnSync('bash', [`${here}reach.sh`, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 400_000 });
  console.log(r.stdout + (r.stderr ? `[stderr] ${r.stderr.slice(0, 1500)}` : ''));
};
const serve = `nohup python3 -m http.server 8080 --bind 0.0.0.0 >/dev/null 2>&1 & sleep 1; ss -ltn 2>/dev/null | grep -c :8080 || true`;
const open = await create(t.templateID, ip);
const locked = await create(t.templateID, ip);
console.log('server in the open VM:', (await sh(open.conn, serve)).out.trim(), '; in the locked VM:', (await sh(locked.conn, serve)).out.trim());
console.log('lockdown exit', (await run(locked.conn, 'root', LOCKDOWN_BIN, [ip, '40080', ca], 60_000)).code);
const A = hostAddressOf(open.id);
const B = hostAddressOf(locked.id);
const GUESTS = `open=${A}=${open.id} locked=${B}=${locked.id}`;
reach(['setup']);
const from = async (label) => {
  const list = [[A, 49983], [A, 8080], [B, 49983], [B, 8080], [process.env.HOST_IP, 3002], [process.env.HOST_IP, 5008], [ip, 3002], [ip, 40080]];
  const s = list.map(([h, p]) => `r=$(timeout 3 bash -c 'exec 3<>/dev/tcp/${h}/${p}; printf "GET /health HTTP/1.0\\r\\n\\r\\n" >&3; head -c 12 <&3' 2>/dev/null | tr -d '\\r\\n'); echo "${h}:${p} \${r:-no answer}"`).join('; ');
  const third = await create(t.templateID, ip);
  console.log(`== another microVM (own firewall not up), ${label}\n${(await sh(third.conn, s, 'root', 60_000)).out}`);
  await kill(third.id);
};
reach(['ask', 'no rule'], { GUESTS });
await from('no rule');
reach(['rule']);
reach(['ask', 'candidate rule'], { GUESTS });
await from('candidate rule');
await kill(open.id);
await kill(locked.id);

console.log('== E2B and the service under the rule');
const work = `
import { createE2bSandbox } from '${here}../../packages/sandbox-e2b/dist/index.js';
import { tarFromFiles } from '${here}../../packages/seams/dist/tar.js';
import { readFileSync } from 'node:fs';
const { deploy, proxy } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sb = await createE2bSandbox(deploy, { owner: 'conformance' });
for (let i = 0; i < 3; i++) {
  const t0 = Date.now();
  const h = await sb.create('reach', 's' + i, { proxy });
  await sb.putFiles(h, tarFromFiles({ 'a.txt': 'works' }), 'worktree');
  const t1 = Date.now();
  const r = await sb.exec(h, { argv: ['/bin/sh', '-c', 'cat a.txt'], env: { PATH: '/usr/bin:/bin' }, cwdRel: 'worktree', timeoutMs: 20000 }).catch((e) => ({ stdout: e.message }));
  await sb.destroy(h);
  console.log('uid', process.getuid(), 'create', t1 - t0, 'ms; exec:', r.stdout.trim());
}
`;
writeFileSync('/tmp/work.mjs', work, { mode: 0o644 });
const asUser = (uid) => {
  const dir = `/tmp/as-${uid}`;
  host(`install -d -m 700 -o ${uid} ${dir}; install -m 600 -o ${uid} ${deploy.sandbox.apiKeyPath} ${dir}/key`);
  const conf = { deploy: { ...deploy, sandbox: { ...deploy.sandbox, apiKeyPath: `${dir}/key` } }, proxy: { url: `http://${ip}:40080`, caPem } };
  writeFileSync(`${dir}/c.json`, JSON.stringify(conf));
  host(`chown ${uid} ${dir}/c.json`);
  const kvm = host('stat -c %g /dev/kvm');
  const pre = uid === 0 ? [] : ['setpriv', `--reuid=${uid}`, `--regid=${host(`id -g ${uid}`)}`, `--groups=${kvm}`];
  const [cmd, ...args] = [...pre, process.execPath, '/tmp/work.mjs', `${dir}/c.json`];
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120_000 });
  console.log(r.stdout + r.stderr.slice(0, 800));
};
asUser(0);
asUser(Number(host('id -u runner')));
console.log(host('nft list table inet asf_guest_in'));
console.log(host(`ps -eo uid,comm,args | grep -E 'orchestrator|client-proxy|/api' | grep -v grep | cut -c1-90 | sort -u | head -12`));
reach(['teardown']);
process.exit(0);
