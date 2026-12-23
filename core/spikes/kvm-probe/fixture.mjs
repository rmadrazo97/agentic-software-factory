// Probe only: live listeners on the host, so a denied probe is a denial and not an empty port.
// argv: address:port... ; `u:` prefix for UDP. Every answer says who answered.
import dgram from 'node:dgram';
import net from 'node:net';

for (const a of process.argv.slice(2)) {
  const udp = a.startsWith('u:');
  const [host, port] = a.replace(/^u:/, '').split(':');
  if (udp) {
    const s = dgram.createSocket('udp4');
    s.on('message', (_, r) => s.send(`ASFPROBE ${a}`, r.port, r.address));
    s.on('error', (e) => console.log('fixture', a, e.code));
    s.bind(Number(port), host);
  } else {
    net
      .createServer((c) => {
        c.on('error', () => {});
        console.log('fixture', a, 'from', c.remoteAddress);
        c.once('data', () => c.end(`HTTP/1.0 200 ASFPROBE ${a}\r\n\r\n`));
      })
      .on('error', (e) => console.log('fixture', a, e.code))
      .listen(Number(port), host);
  }
}
console.log('fixture up:', process.argv.slice(2).join(' '));
