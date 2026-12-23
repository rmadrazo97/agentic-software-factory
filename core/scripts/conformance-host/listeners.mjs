// Live listeners on the host for the conformance run's probes, so that a refused connection is a
// refusal and not an empty port: node listeners.mjs <address:port>... Answers any first bytes.
import { createServer } from 'node:net';

for (const at of process.argv.slice(2)) {
  const [host, port] = at.split(':');
  createServer((c) => {
    c.on('error', () => {});
    c.once('data', () => c.end(`HTTP/1.0 200 OK\r\n\r\n${at}\n`));
  })
    .on('error', (e) => {
      console.error(`listeners: ${at}: ${e.code}`);
      process.exit(1);
    })
    .listen(Number(port), host, () => console.log(`listening on ${at}`));
}
