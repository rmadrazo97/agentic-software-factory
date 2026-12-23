// RT-2, probe only: microVM start, pause and resume time, and memory. node rt2.mjs <template> <ip> <n>
import { api, create, host, kill, now, sh, templateByName } from './lib.mjs';

const [, , name, ip, n = '12'] = process.argv;
const t = await templateByName(name);
const stats = (label, xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
  console.log(`${label}: n=${s.length} min ${q(0)} median ${q(0.5)} p90 ${q(0.9)} max ${q(1)} ms`);
};
console.log(`\n==== RT-2 template ${name}: ${t.cpuCount} vCPU, ${t.memoryMB} MB, disk ${t.diskSizeMB} MB`);
const mem = (l) =>
  console.log(
    `${l}:`,
    host(
      'free -m | awk \'NR==2{print "used "$3" MB, available "$7" MB of "$2}\'; grep -E \'HugePages_(Total|Free)\' /proc/meminfo | xargs',
    ),
  );
mem('memory, stack up, no microVM');
console.log(host("sudo docker stats --no-stream --format '{{.Name}} {{.MemUsage}}'"));
const c = [],
  x = [],
  p = [],
  r = [],
  rx = [];
for (let i = 0; i < Number(n); i += 1) {
  let t0 = now();
  const s = await create(t.templateID, ip);
  c.push(now() - t0);
  const o = await sh(s.conn, 'cut -d" " -f1 /proc/uptime; uname -r');
  x.push(now() - t0);
  if (i === 0) {
    console.log('first microVM: guest uptime and kernel', o.out.trim().split('\n').join(' '));
    mem('memory, one microVM');
  }
  if (i < 5) {
    t0 = now();
    const ps = await api('POST', `/sandboxes/${s.id}/pause`);
    p.push(now() - t0);
    if (ps.status !== 204) console.log('pause: HTTP', ps.status, ps.json?.message ?? '');
    t0 = now();
    const co = await api('POST', `/sandboxes/${s.id}/connect`, { timeout: 600 });
    r.push(now() - t0);
    if (co.status > 201) console.log('connect: HTTP', co.status, co.json?.message ?? '');
    else {
      await sh({ ...s.conn, accessToken: co.json.envdAccessToken ?? s.conn.accessToken }, 'true');
      rx.push(now() - t0);
    }
  }
  await kill(s.id);
  await new Promise((q) => setTimeout(q, 1000));
}
stats('create (API answer)', c);
stats('create to first command done', x);
stats('pause', p);
stats('resume (API answer)', r);
if (rx.length) stats('resume to first command done', rx);
