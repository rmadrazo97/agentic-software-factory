// A stand-in for the `envoy` binary in EnvoyRunner's lifecycle tests (no Envoy in the build
// container). It reads the config the runner wrote, opens every socket listener there, answers
// each request with 403 and writes one access-log line per request in the rendered JSON format,
// to the path the config names. It proves nothing about Envoy's rules; the real binary runs in the
// CI job (envoy-runner.envoy.test.ts). Flags before Envoy's own:
//   --fake-exit-after <ms>   exit 3 after <ms> (a crash); 0: at once, before any listener
//   --fake-no-listen         open no listener (a start that never gets ready)
//   --fake-report <path>     write {env, argv, uid} to <path> at start
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};
const configPath = flag('--config-path');
if (!configPath) process.exit(2);
const config = JSON.parse(readFileSync(configPath, 'utf8'));

const report = flag('--fake-report');
if (report) writeFileSync(report, JSON.stringify({ env: process.env, argv, uid: process.getuid?.() }));
const exitAfter = flag('--fake-exit-after');
if (exitAfter === '0') process.exit(3);
if (exitAfter) setTimeout(() => process.exit(3), Number(exitAfter));
process.on('SIGTERM', () => process.exit(0));

if (!argv.includes('--fake-no-listen')) {
  for (const l of config.static_resources.listeners) {
    const at = l.address?.socket_address;
    if (!at) continue;
    const hcm = l.filter_chains[0].filters[0].typed_config;
    const log = hcm.access_log[0].typed_config.path;
    net
      .createServer((s) => {
        s.on('error', () => s.destroy());
        let buf = '';
        s.on('data', (d) => {
          buf += d.toString('latin1');
          const end = buf.indexOf('\r\n\r\n');
          if (end < 0) return;
          const [method = '', target = ''] = buf.slice(0, end).split('\r\n')[0].split(' ');
          const line = { listener: l.name, authority: target, method, code: 403, action: 'deny', class: 'default' };
          appendFileSync(log, `${JSON.stringify(line)}\n`);
          s.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n');
        });
      })
      .listen(at.port_value, at.address);
  }
}
setInterval(() => {}, 1 << 30);
