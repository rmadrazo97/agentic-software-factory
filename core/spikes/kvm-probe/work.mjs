// Probe only: three steps as the service makes them. work.mjs <ip> <service.yaml> <uid...>
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { makeSandboxCa } from '../../packages/proxy/dist/ca.js';
import { createE2bSandbox } from '../../packages/sandbox-e2b/dist/index.js';
import { tarFromFiles } from '../../packages/seams/dist/tar.js';

if (process.argv[2] === 'child') {
  const { deploy, proxy } = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  const sb = await createE2bSandbox(deploy, { owner: 'conformance' });
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    const h = await sb.create('reach', `s${i}`, { proxy });
    await sb.putFiles(h, tarFromFiles({ 'a.txt': 'works' }), 'worktree');
    const t1 = Date.now();
    const r = await sb.exec(h, { argv: ['/bin/sh', '-c', 'cat a.txt'], env: { PATH: '/usr/bin:/bin' }, cwdRel: 'worktree', timeoutMs: 20000 });
    await sb.destroy(h);
    console.log('uid', process.getuid(), 'create', t1 - t0, 'ms; exec:', r.stdout.trim());
  }
  process.exit(0);
}
const { execFileSync } = await import('node:child_process');
const host = (cmd) => execFileSync('bash', ['-c', cmd], { encoding: 'utf8' }).trim();
const [, me, ip, configPath, ...uids] = process.argv;
const { deploy } = JSON.parse(readFileSync(configPath, 'utf8'));
const caPem = (await makeSandboxCa(['no-read-host.invalid'])).caPem;
let bad = 0;
for (const uid of uids.map(Number)) {
  const dir = `/tmp/as-${uid}`;
  host(`install -d -m 700 -o ${uid} ${dir}; install -m 600 -o ${uid} ${deploy.sandbox.apiKeyPath} ${dir}/key`);
  const conf = { deploy: { ...deploy, sandbox: { ...deploy.sandbox, apiKeyPath: `${dir}/key` } }, proxy: { url: `http://${ip}:40080`, caPem } };
  writeFileSync(`${dir}/c.json`, JSON.stringify(conf));
  host(`chown ${uid} ${dir}/c.json`);
  const pre = uid === 0 ? [] : ['setpriv', `--reuid=${uid}`, `--regid=${host(`id -g ${uid}`)}`, `--groups=${host('stat -c %g /dev/kvm')}`];
  const [cmd, ...args] = [...pre, process.execPath, me, 'child', `${dir}/c.json`];
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 150_000 });
  console.log(r.stdout + r.stderr.slice(0, 800));
  if (r.status !== 0) bad = 1;
}
process.exit(bad);
