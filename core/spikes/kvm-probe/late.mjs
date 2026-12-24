// Probe only: a connection into a microVM from before `install`, then E2B restarted. Root.
import { execFileSync, spawn } from 'node:child_process';
import { create, host, hostAddressOf, templateByName } from './lib.mjs';

const ip = process.argv[2];
const vm = await create((await templateByName('asf-step')).templateID, ip);
const at = hostAddressOf(vm.id);
host('nft delete table inet asf_sandbox_guard');
const src = `const s=require('net').connect(49983,process.argv[1]);
s.on('connect',()=>console.log('open'));s.on('data',d=>console.log(String(d).split('\\r')[0]));
s.on('close',()=>{console.log('closed');process.exit()});s.on('error',e=>console.log(e.code));
process.stdin.on('data',()=>s.write('GET /health HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n'))`;
const say = (label) => (d) => console.log(`${label}: ${String(d).trim().replaceAll('\n', ', ')}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = () => {
  const c = spawn(process.execPath, ['-e', src, at], { uid: 65534, gid: 65534, env: {} });
  return c;
};
const old = ask();
old.stdout.on('data', say('nobody, connected before install'));
await wait(1500);
execFileSync('bash', ['-c', process.env.INSTALL], { stdio: 'inherit' });
const late = ask();
late.stdout.on('data', say('nobody, connecting after install'));
await wait(1500);
old.stdin.write('x');
await wait(1500);
console.log(`microVM processes before the restart: ${host('pgrep -cx firecracker || true')}`);
execFileSync('docker', ['compose', '--progress', 'quiet', 'restart'], { cwd: process.env.EMBED_DIR, stdio: 'inherit' });
await wait(3000);
console.log(`microVM processes after the restart: ${host('pgrep -cx firecracker || true')}`);
console.log(`root to the old address: ${host(`timeout 3 bash -c 'exec 3<>/dev/tcp/${at}/49983' 2>/dev/null && echo open || echo closed`)}`);
if (old.exitCode === null) old.stdin.write('x');
await wait(10000);
console.log(old.exitCode === null ? 'the old connection has not ended, and got no answer unless a line above says so' : 'the old connection ended');
old.kill();
late.kill();
process.exit(0);
