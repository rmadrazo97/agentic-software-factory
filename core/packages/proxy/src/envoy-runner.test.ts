// EnvoyRunner's process lifecycle on a stand-in binary (`test/fake-envoy.mjs`, run by `node`):
// the run folder and its modes, the files Envoy is given, the empty environment, readiness, the
// fail-closed refusals (plan, secret, guard, digest), crash → onExit, stop, and restart recovery.
// Envoy's own rules are the contract run on the real binary (envoy-runner.envoy.test.ts).
import { createHash, X509Certificate } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EgressPlan, InjectRule, ModelRule } from '@asf/seams';
import { hostPortOf, proxyConnect } from '@asf/seams/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EnvoyRunner, type EnvoyRunnerOptions } from './envoy-runner.js';
import { checkEnvoyConfig } from './validate.js';

const FAKE = fileURLToPath(new URL('../test/fake-envoy.mjs', import.meta.url));
const FAKE_DIGEST = `sha256:${createHash('sha256')
  .update(await readFile(FAKE))
  .digest('hex')}`;
const CANARY = 'asf-canary-runner-7c1e';
const RULE: InjectRule = {
  host: 'api.example.com',
  methods: ['GET'],
  pathPrefix: '/v1/',
  header: 'x-api-key',
  secretRef: 'canary',
};

function plan(runId: string, over: Partial<EgressPlan['sandbox']> = {}, seat = true): EgressPlan {
  return {
    runId,
    sandbox: { mirrors: ['registry.npmjs.org'], tunnels: ['github.com'], open: false, inject: [], ...over },
    seat: seat ? { passThrough: ['api.anthropic.com'] } : null,
  };
}

let root: string;
let runners: EnvoyRunner[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-envoy-runner-'));
  runners = [];
});
afterEach(async () => {
  for (const r of runners) for (const h of await r.list()) await r.stop(h);
  await rm(root, { recursive: true, force: true });
});

function runner(over: Partial<EnvoyRunnerOptions> = {}, fakeFlags: string[] = []): EnvoyRunner {
  const r = new EnvoyRunner({
    envoyBin: FAKE,
    envoyDigest: FAKE_DIGEST,
    listenHost: '127.0.0.1',
    seatPort: 0,
    runRoot: join(root, 'runs'),
    runAs: null,
    // No host firewall in this container: the guard is the test's, stated here.
    guard: async () => ({ ok: true }),
    readyTimeoutMs: 5000,
    launch: (bin, args) => ({ command: process.execPath, args: [bin, ...fakeFlags, ...args] }),
    ...over,
  });
  runners.push(r);
  return r;
}

const mode = async (p: string) => (await stat(p)).mode & 0o777;
const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

describe('EnvoyRunner (stand-in binary)', () => {
  it('writes the run folder (0700, files 0600), starts Envoy with an empty environment, lists and stops it', async () => {
    const report = join(root, 'report.json');
    const r = runner({}, ['--fake-report', report]);
    const p = plan('run-a', { inject: [RULE] });
    const h = await r.start(p, { canary: CANARY });
    const runDir = join(root, 'runs', h.id);

    expect(h.id).toMatch(/^envoy-run-a-[0-9a-f]{8}$/);
    expect(h.runId).toBe('run-a');
    expect(new URL(h.sandbox.url).hostname).toBe('127.0.0.1');
    expect(new URL(h.seat?.url ?? '').port).not.toBe(new URL(h.sandbox.url).port);
    expect(await mode(runDir)).toBe(0o700);
    expect(await mode(join(runDir, 'sds'))).toBe(0o700);
    const files = ['envoy.json', 'access.log', 'handle.json', 'pid', 'sds/leaf.yaml', 'sds/secret-canary.yaml'];
    for (const f of files) expect(await mode(join(runDir, f)), f).toBe(0o600);
    expect((await readdir(runDir)).sort()).toEqual(['access.log', 'envoy.json', 'handle.json', 'pid', 'sds']);

    // The config is the checked render of this plan, on this run's folder and ports.
    const config = JSON.parse(await readFile(join(runDir, 'envoy.json'), 'utf8'));
    expect(checkEnvoyConfig(config, p)).toEqual([]);
    expect(JSON.stringify(config)).toContain(`${runDir}/access.log`);
    // The leaf is signed by the CA the sandbox gets, for exactly the read hosts.
    const leafSds = JSON.parse(await readFile(join(runDir, 'sds/leaf.yaml'), 'utf8'));
    expect(leafSds.resources[0].name).toBe('sandbox_leaf');
    const leaf = new X509Certificate(leafSds.resources[0].tls_certificate.certificate_chain.inline_string);
    expect(leaf.verify(new X509Certificate(h.sandbox.caPem).publicKey)).toBe(true);
    expect(leaf.subjectAltName).toBe('DNS:registry.npmjs.org, DNS:api.example.com');
    expect(h.sandbox.caPem).not.toMatch(/PRIVATE/);
    // The secret is in its SDS file and nowhere else the runner wrote or returned.
    const secretSds = JSON.parse(await readFile(join(runDir, 'sds/secret-canary.yaml'), 'utf8'));
    expect(secretSds.resources[0]).toMatchObject({
      name: 'canary',
      generic_secret: { secret: { inline_string: CANARY } },
    });
    for (const f of ['envoy.json', 'handle.json', 'pid', 'access.log'])
      expect(await readFile(join(runDir, f), 'utf8'), f).not.toContain(CANARY);
    expect(JSON.stringify([h, await r.list(), await r.denials(h)])).not.toContain(CANARY);

    // Envoy's process: no environment at all, the secret not in its argv.
    const rep = JSON.parse(await readFile(report, 'utf8'));
    expect(Object.keys(rep.env).filter((k) => k !== '__CF_USER_TEXT_ENCODING')).toEqual([]);
    expect(rep.argv).toEqual(
      expect.arrayContaining(['--config-path', join(runDir, 'envoy.json'), '--disable-hot-restart']),
    );
    expect(JSON.stringify(rep.argv)).not.toContain(CANARY);

    expect((await r.list('run-a')).map((x) => x.id)).toEqual([h.id]);
    expect(await r.list('other')).toEqual([]);
    await r.stop(h);
    await r.stop(h);
    expect(await exists(runDir)).toBe(false);
    expect(await r.list()).toEqual([]);
  });

  it('a plan with no read host gets a CA that vouches for nobody and no sds folder; no seat block, no seat listener', async () => {
    const r = runner();
    const h = await r.start(plan('run-b', { mirrors: [] }, false), {});
    // The sandbox refuses a proxy without exactly one certificate (`bad-proxy`), so it gets one:
    // its own, its key gone, constrained to a name that cannot exist.
    const ca = new X509Certificate(h.sandbox.caPem);
    expect(ca.ca).toBe(true);
    expect(ca.raw.toString('latin1')).toContain('no-read-host.invalid');
    expect(h.sandbox.caPem).not.toMatch(/PRIVATE/);
    const other = await r.start(plan('run-b2', { mirrors: [] }, false), {});
    expect(other.sandbox.caPem).not.toBe(h.sandbox.caPem);
    expect(h.seat).toBeNull();
    expect(await exists(join(root, 'runs', h.id, 'sds'))).toBe(false);
  });

  it('reads denials from the access log, per host and port; kept after stop', async () => {
    const r = runner();
    const h = await r.start(plan('run-c'), {});
    const at = hostPortOf(h.sandbox.url);
    for (const a of ['evil.example:443', 'evil.example:443', 'github.com:22']) {
      const { status, socket } = await proxyConnect(at, a);
      socket.destroy();
      expect(status).toBe(403);
    }
    expect(await r.denials(h)).toEqual([
      { host: 'evil.example', port: 443, count: 2 },
      { host: 'github.com', port: 22, count: 1 },
    ]);
    await r.stop(h);
    expect(await r.denials(h)).toEqual([
      { host: 'evil.example', port: 443, count: 2 },
      { host: 'github.com', port: 22, count: 1 },
    ]);
  });

  it('refuses a bad plan and a missing secret at once, naming no secret, and makes no folder', async () => {
    const r = runner();
    const bad = { ...plan('run-d', { inject: [RULE] }), runId: 'run d/..' };
    const err = await r.start(bad, { other: CANARY }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'ProxyRefused' });
    expect((err as { refusals: { rule: string }[] }).refusals.map((x) => x.rule).sort()).toEqual([
      'bad-plan',
      'missing-secret',
    ]);
    expect(JSON.stringify(err) + String(err)).not.toContain(CANARY);
    expect(await exists(join(root, 'runs'))).toBe(false);
  });

  it('v0.7: refuses a model rule or a binding until spikes T-1 and ID-1, naming no secret, and makes no folder', async () => {
    const r = runner();
    const model: ModelRule = {
      host: 'api.anthropic.com',
      methods: ['POST'],
      paths: ['/v1/messages'],
      unmeteredPaths: [],
      header: 'x-api-key',
      valuePrefix: '',
      secretRef: 'model-key',
      strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
      stripValues: [],
      keepValues: [],
      models: ['m-1'],
      mode: 'count',
      maxOpenCalls: 4,
    };
    const err = await r.start({ ...plan('run-m', {}, false), model }, { 'model-key': CANARY }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'ProxyRefused' });
    expect((err as { refusals: { rule: string }[] }).refusals.map((x) => x.rule)).toEqual(['bad-model-rule']);
    expect(JSON.stringify(err) + String(err)).not.toContain(CANARY);
    const mcp = await r
      .start({ ...plan('run-n', {}, false), mcp: { port: 7462, path: '/mcp' } }, {})
      .catch((e: unknown) => e);
    expect((mcp as { refusals: { rule: string }[] }).refusals.map((x) => x.rule)).toEqual(['bad-mcp-rule']);
    expect(await exists(join(root, 'runs'))).toBe(false);
  });

  it('refuses to start without the host-firewall guard (default: Envoy needs its own user); checks again later', async () => {
    const noUser = runner({ guard: undefined });
    await expect(noUser.start(plan('run-e'), {})).rejects.toMatchObject({
      name: 'EnvoyRunnerError',
      code: 'unguarded',
    });
    const rootUser = runner({ guard: undefined, runAs: { uid: 0, gid: 0 } });
    await expect(rootUser.start(plan('run-e'), {})).rejects.toMatchObject({ code: 'unguarded' });
    let ok = false;
    const later = runner({ guard: async () => (ok ? { ok: true } : { ok: false, reason: 'no rule' }) });
    await expect(later.start(plan('run-e'), {})).rejects.toMatchObject({ code: 'unguarded' });
    expect(await exists(join(root, 'runs'))).toBe(false);
    ok = true;
    await expect(later.start(plan('run-e'), {})).resolves.toMatchObject({ runId: 'run-e' });
  });

  it('refuses a binary that is not the pinned one', async () => {
    const r = runner({ envoyDigest: `sha256:${'0'.repeat(64)}` });
    await expect(r.start(plan('run-f'), {})).rejects.toMatchObject({ code: 'digest-mismatch' });
    const s = runner({ envoyDigest: 'latest' });
    await expect(s.start(plan('run-f'), {})).rejects.toMatchObject({ code: 'digest-mismatch' });
    const m = runner({ envoyBin: join(root, 'missing') });
    await expect(m.start(plan('run-f'), {})).rejects.toMatchObject({ code: 'start-failed' });
  });

  it('a start that never gets ready, or exits, fails and leaves no folder or process', async () => {
    const slow = runner({ readyTimeoutMs: 400 }, ['--fake-no-listen']);
    await expect(slow.start(plan('run-g'), {})).rejects.toMatchObject({ code: 'start-failed' });
    const dies = runner({}, ['--fake-exit-after', '0']);
    await expect(dies.start(plan('run-g'), {})).rejects.toMatchObject({ code: 'start-failed' });
    // Only the port quarantine stays (review M1): no run folder.
    expect(await readdir(join(root, 'runs'))).toEqual(['ports.json']);
    expect(await slow.list()).toEqual([]);
  });

  it('an exit nobody asked for calls onExit once and removes the folder (inv-47)', async () => {
    const r = runner({}, ['--fake-exit-after', '600']);
    const h = await r.start(plan('run-h'), {});
    let calls = 0;
    r.onExit(h, () => {
      calls += 1;
    });
    for (let i = 0; i < 60 && calls === 0; i += 1) await new Promise((res) => setTimeout(res, 50));
    expect(calls).toBe(1);
    expect(await exists(join(root, 'runs', h.id))).toBe(false);
    expect(await r.list()).toEqual([]);
    // Registered after the crash: called at once (the proxy is gone), still once.
    let late = 0;
    r.onExit(h, () => {
      late += 1;
    });
    await new Promise((res) => setTimeout(res, 20));
    expect(late).toBe(1);
    expect(calls).toBe(1);
    // stop after a crash is a no-op; stop never calls onExit.
    await r.stop(h);
    const k = await r.start(plan('run-h2'), {});
    let after = 0;
    r.onExit(k, () => {
      after += 1;
    });
    await r.stop(k);
    await new Promise((res) => setTimeout(res, 100));
    expect(after).toBe(0);
  });

  it('a new runner on the same root lists and stops what an earlier one left; drops a dead one', async () => {
    const first = runner();
    const h = await first.start(plan('run-i'), {});
    const pid = Number(await readFile(join(root, 'runs', h.id, 'pid'), 'utf8'));
    // A folder whose Envoy is gone (a pid that is not an Envoy serving it).
    const dead = join(root, 'runs', 'envoy-run-j-0badc0de');
    await mkdir(dead, { mode: 0o700 });
    await writeFile(join(dead, 'handle.json'), JSON.stringify({ ...h, id: 'envoy-run-j-0badc0de', runId: 'run-j' }));
    await writeFile(join(dead, 'pid'), `${process.pid}\n`);

    const second = runner();
    const listed = await second.list();
    expect(listed.map((x) => x.id)).toEqual([h.id]);
    expect(listed[0]).toEqual(h);
    expect(await exists(dead)).toBe(false);
    await second.stop(h);
    expect(await exists(join(root, 'runs', h.id))).toBe(false);
    let alive = true;
    for (let i = 0; i < 40 && alive; i += 1) {
      try {
        process.kill(pid, 0);
        await new Promise((res) => setTimeout(res, 50));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });

  it('review m4: the guard runs before every start; an ok is never cached', async () => {
    let calls = 0;
    let ok = true;
    const r = runner({
      guard: async () => {
        calls += 1;
        return ok ? { ok: true } : { ok: false, reason: 'table flushed' };
      },
    });
    await r.start(plan('run-g1'), {});
    await r.start(plan('run-g2'), {});
    expect(calls).toBe(2);
    ok = false;
    await expect(r.start(plan('run-g3'), {})).rejects.toMatchObject({ code: 'unguarded' });
    expect(calls).toBe(3);
  });

  it('review M1: a sandbox listener port is never handed out twice within the quarantine, across restarts', async () => {
    const free = async () => {
      const r0 = runner();
      const h0 = await r0.start(plan('probe-port', {}, false), {});
      const port = Number(new URL(h0.sandbox.url).port);
      await r0.stop(h0);
      return port;
    };
    // Two ports the kernel gave out (so free now), handed to the runner in a fixed order.
    const a = await free();
    let b = await free();
    while (b === a) b = await free();
    await rm(join(root, 'runs', 'ports.json'));
    const queue = [a, a, a, b];
    const pick = async () => queue.shift() ?? b;

    const first = runner({ freePort: pick });
    const h1 = await first.start(plan('run-q1', {}, false), {});
    expect(new URL(h1.sandbox.url).port).toBe(String(a));
    await first.stop(h1);
    // A new process (restart) on the same root: `a` is still in quarantine, so it gets `b`.
    const second = runner({ freePort: pick });
    const h2 = await second.start(plan('run-q2', {}, false), {});
    expect(new URL(h2.sandbox.url).port).toBe(String(b));
    expect(
      Object.keys(JSON.parse(await readFile(join(root, 'runs', 'ports.json'), 'utf8')))
        .map(Number)
        .sort(),
    ).toEqual([a, b].sort());
    await second.stop(h2);
    // Past the quarantine the port may be used again.
    await writeFile(join(root, 'runs', 'ports.json'), JSON.stringify({ [a]: Date.now() - 1, [b]: Date.now() - 1 }));
    const third = runner({ freePort: async () => a });
    const h3 = await third.start(plan('run-q3', {}, false), {});
    expect(new URL(h3.sandbox.url).port).toBe(String(a));
    await third.stop(h3);
    // A corrupt quarantine file refuses the start (fail closed).
    await writeFile(join(root, 'runs', 'ports.json'), 'not json');
    await expect(runner().start(plan('run-q4', {}, false), {})).rejects.toMatchObject({ code: 'start-failed' });
  });

  it('review m1: listenHost is one unicast address: 0.0.0.0, broadcast and multicast are refused', () => {
    for (const listenHost of ['0.0.0.0', '0.1.2.3', '224.0.0.1', '255.255.255.255', 'localhost'])
      expect(() => runner({ listenHost }), listenHost).toThrow(/listenHost/);
    expect(() => runner({ listenHost: '127.0.0.1' })).not.toThrow();
  });

  it('review m5: the pid is written right after spawn, so an Envoy still getting ready is listed by a restart', async () => {
    const r = runner({ readyTimeoutMs: 4000 }, ['--fake-no-listen']);
    const starting = r.start(plan('run-p'), {}).catch((e: unknown) => e);
    let dir: string | undefined;
    for (let i = 0; i < 80 && !dir; i += 1) {
      for (const n of await readdir(join(root, 'runs')).catch(() => [] as string[]))
        if (n.startsWith('envoy-run-p-') && (await exists(join(root, 'runs', n, 'pid')))) dir = n;
      if (!dir) await new Promise((res) => setTimeout(res, 25));
    }
    expect(dir).toBeDefined();
    // What a restarted service sees while that Envoy is still starting: it is listed, not dropped.
    const restarted = runner();
    expect((await restarted.list()).map((h) => h.id)).toEqual([dir]);
    expect(await starting).toMatchObject({ code: 'start-failed' });
  });

  it('list during a start does not take the starting folder for a leftover', async () => {
    const r = runner();
    const starting = r.start(plan('run-k'), {});
    const seen: string[][] = [];
    for (let i = 0; i < 10; i += 1) seen.push((await r.list()).map((x) => x.id));
    const h = await starting;
    expect(await exists(join(root, 'runs', h.id, 'envoy.json'))).toBe(true);
    expect((await r.list()).map((x) => x.id)).toEqual([h.id]);
  });
});

const isRoot = process.getuid?.() === 0;
describe.skipIf(!isRoot)('EnvoyRunner runAs (root)', () => {
  it('Envoy runs as its own user and owns its run folder; the service keeps reading the log', async () => {
    const nobody = { uid: 65534, gid: 65534 };
    // The stand-in must be readable by that user: copy it next to the run root.
    const bin = join(root, 'fake-envoy.mjs');
    await writeFile(bin, await readFile(FAKE), { mode: 0o644 });
    const { chmod } = await import('node:fs/promises');
    await chmod(root, 0o755);
    const report = join(root, 'report');
    await mkdir(report, { mode: 0o777 });
    await chmod(report, 0o777);
    const r = runner({ envoyBin: bin, runAs: nobody }, ['--fake-report', join(report, 'r.json')]);
    const h = await r.start(plan('run-l'), {});
    const runDir = join(root, 'runs', h.id);
    expect((await stat(runDir)).uid).toBe(65534);
    expect((await stat(join(runDir, 'sds/leaf.yaml'))).uid).toBe(65534);
    expect((await stat(join(runDir, 'handle.json'))).uid).toBe(0);
    expect(JSON.parse(await readFile(join(report, 'r.json'), 'utf8')).uid).toBe(65534);
    const { status, socket } = await proxyConnect(hostPortOf(h.sandbox.url), 'evil.example:443');
    socket.destroy();
    expect(status).toBe(403);
    expect(await r.denials(h)).toEqual([{ host: 'evil.example', port: 443, count: 1 }]);
  });
});
