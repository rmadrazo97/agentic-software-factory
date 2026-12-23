// `proxyContract` on EnvoyRunner with the real `envoy` binary (plan-v0.6 V6-5: "on EnvoyRunner in
// the CI job"). It runs only where everything it needs exists; anywhere else it is reported as
// skipped, never passed. Needs: an Envoy binary (`ENVOY_BIN`, or `envoy` on PATH), root (ports
// 443 on 127.0.0.x, a mount namespace, nftables), `unshare`, `setpriv`, `nft`, `mount`.
//
// The fixture, all on this host and torn down after:
// - addresses of 127.0.77.0/24, since GitHub's hosted runners sometimes have a process of their own
//   (`outbound-proxy`) on 127.0.0.2:443;
// - the contract names resolve through a hosts file bind-mounted over /etc/hosts in Envoy's own
//   mount namespace: tunnel/seat/unlisted → 127.0.77.2 (a TCP forwarder to the echo upstream),
//   mirror/inject → 127.0.77.3 (a TLS forwarder, its leaf from a fixture CA, to the HTTP upstream),
//   privateName → 127.0.77.4 (another echo forwarder: reaching it would pass the tunnel);
// - the fixture CA is bind-mounted over the system CA bundle the rendered config trusts upstream;
// - Envoy runs as uid 65534 under the generated host firewall (`hostFirewall`), whose only
//   exceptions are 127.0.77.2:443 and 127.0.77.3:443, standing in for public hosts. So the
//   contract's "a listed name resolving to a private address" is refused by the kernel, as on the
//   KVM host, and `probeHostFirewall` (the runner's default guard) sees the rule.
// Not verified here (no Envoy in the build container): that Envoy's c-ares resolver reads
// /etc/hosts for the dynamic forward proxy. If it does not, the allow cases fail loudly.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { PROXY_CONTRACT_NAMES, proxyContract } from '@asf/seams/contract';
import { afterAll, describe, it } from 'vitest';
import { makeSandboxCa } from './ca.js';
import { EnvoyRunner } from './envoy-runner.js';
import { hostFirewall, renderNft } from './host-firewall.js';
import { findEnvoyBinary } from './validate.js';

function which(cmd: string): string | null {
  try {
    return execFileSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

const envoyBin = await findEnvoyBinary();
const tools = { unshare: which('unshare'), setpriv: which('setpriv'), nft: which('nft'), mount: which('mount') };
const ready = envoyBin !== null && process.getuid?.() === 0 && Object.values(tools).every((t) => t !== null);
const ENVOY_UID = 65534;
const TABLE = `asf_contract_${process.pid}`;

if (!ready) {
  describe('proxyContract: EnvoyRunner (real envoy)', () => {
    it.skip(`needs an Envoy binary, root, unshare, setpriv, nft and mount (envoy: ${envoyBin ?? 'none'})`, () => {});
  });
} else {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => {
    for (const c of cleanups.reverse()) await c().catch(() => {});
  });

  /** A forwarder on `address:443` to `to`, optionally ending TLS first. */
  async function forwarder(address: string, to: { host: string; port: number }, tlsOpts?: tls.TlsOptions) {
    const pipe = (client: net.Socket | tls.TLSSocket) => {
      const up = net.connect(to);
      client.on('error', () => up.destroy());
      up.on('error', () => client.destroy());
      client.pipe(up).pipe(client);
    };
    const server = tlsOpts ? tls.createServer(tlsOpts, pipe) : net.createServer(pipe);
    await new Promise<void>((res, rej) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        // Whoever has the port is on this machine now and may not be when someone looks.
        const who =
          e.code === 'EADDRINUSE' ? spawnSync('ss', ['-Hltnp', 'sport = :443'], { encoding: 'utf8' }).stdout : '';
        rej(who ? new Error(`${e.message}; listening on 443:\n${who}`) : e);
      });
      server.listen(443, address, res);
    });
    cleanups.push(() => new Promise((res) => server.close(() => res())));
  }

  proxyContract('EnvoyRunner (real envoy)', async (up) => {
    const n = PROXY_CONTRACT_NAMES;
    const dir = await mkdtemp(join(tmpdir(), 'asf-envoy-contract-'));
    await chmod(dir, 0o755);
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const upstreamCa = await makeSandboxCa([n.mirror, n.inject]);
    await forwarder('127.0.77.2', up.echo);
    await forwarder('127.0.77.3', up.http, { key: upstreamCa.leafKeyPem, cert: upstreamCa.leafCertPem });
    await forwarder('127.0.77.4', up.echo);

    const hosts = join(dir, 'hosts');
    await writeFile(
      hosts,
      [
        '127.0.0.1 localhost',
        `127.0.77.2 ${n.tunnel} ${n.seat} ${n.unlisted}`,
        `127.0.77.3 ${n.mirror} ${n.inject}`,
        `127.0.77.4 ${n.privateName}`,
        '',
      ].join('\n'),
      { mode: 0o644 },
    );
    const bundle = join(dir, 'ca-bundle.crt');
    await writeFile(bundle, upstreamCa.caPem, { mode: 0o644 });

    const rules = join(dir, 'rules.nft');
    await writeFile(
      rules,
      renderNft(
        hostFirewall({
          uid: ENVOY_UID,
          resolvers: [],
          table: TABLE,
          allow: [
            { address: '127.0.77.2', port: 443 },
            { address: '127.0.77.3', port: 443 },
          ],
        }),
      ),
    );
    execFileSync(tools.nft as string, ['-f', rules]);
    cleanups.push(async () => {
      spawnSync(tools.nft as string, ['delete', 'table', 'inet', TABLE]);
    });

    const proxy = new EnvoyRunner({
      envoyBin: envoyBin as string,
      envoyDigest: `sha256:${execFileSync('sha256sum', [envoyBin as string], { encoding: 'utf8' }).split(' ')[0]}`,
      listenHost: '127.0.0.1',
      seatPort: 0,
      runRoot: join(dir, 'runs'),
      runAs: { uid: ENVOY_UID, gid: ENVOY_UID },
      // The default guard: probeHostFirewall as the Envoy user.
      launch: (bin, args, runAs) => ({
        command: tools.unshare as string,
        args: [
          '--mount',
          '--propagation',
          'private',
          '--',
          '/bin/sh',
          '-c',
          `${tools.mount} --bind "$1" /etc/hosts && ${tools.mount} --bind "$2" /etc/ssl/certs/ca-certificates.crt && shift 2 && exec ${tools.setpriv} --reuid=${runAs?.uid} --regid=${runAs?.gid} --clear-groups -- "$@"`,
          'sh',
          hosts,
          bundle,
          bin,
          ...args,
        ],
        switchesUser: true,
      }),
    });
    return {
      proxy,
      readVia: 'ended-tls',
      crash: async (h) => {
        const pid = Number(readFileSync(join(dir, 'runs', h.id, 'pid'), 'utf8'));
        process.kill(pid, 'SIGKILL');
      },
      cleanup: async () => {
        for (const h of await proxy.list()) await proxy.stop(h);
      },
    };
  });
}
