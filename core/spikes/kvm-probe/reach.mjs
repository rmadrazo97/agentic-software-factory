// Probe only: reach.sh from every vantage point, without and with the asf_sandbox_guard, then E2B under it.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { LOCKDOWN_BIN } from '../../packages/sandbox-e2b/dist/index.js';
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
host('nft delete table inet asf_sandbox_guard');
reach(['ask', 'no rule'], { GUESTS });
await from('no rule');
console.log(host(process.env.INSTALL_TABLES));
reach(['ask', 'asf_sandbox_guard'], { GUESTS });
await from('asf_sandbox_guard');
await kill(open.id);
await kill(locked.id);

console.log(host('nft list table inet asf_sandbox_guard'));
reach(['teardown']);
process.exit(0);
