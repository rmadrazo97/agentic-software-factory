// Scenario (bg), plan-v0.6 §9, inv-52 (security 4): `egress: open` never runs with private code, and
// a package mirror is read-only.
// - A lane with `egress: open` on a private repo: refused at the gate before any proxy, microVM or
//   harness (`egress-open-private`).
// - With `package-mirrors`: a read from the fake mirror through the run proxy works (as `npm install`
//   reads); a write (as `npm publish` sends) gets 403 and never reaches the mirror.
// `curl` stands in for npm: the proxy decides by method, host and path, not by client.
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { factoryYaml, OWNER, policyYaml } from './support/repo.js';
import { MIRROR_HOST, World } from './support/world.js';

const CURL = ['/usr/bin/curl', '/bin/curl'].find((p) => existsSync(p));
/** A public address the reference proxy accepts for the mirror; its dialer maps it to the fake mirror. */
const MIRROR_IP = '104.16.0.35';

describe.skipIf(!hasDatabase)('(bg) open egress and read-only mirrors', () => {
  let w: World;
  let dir: string | undefined;
  let mirror: Server | undefined;
  afterEach(async () => {
    await w?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
    await new Promise<void>((r) => (mirror ? mirror.close(() => r()) : r()));
    mirror = undefined;
    dir = undefined;
  }, 30_000);
  afterAll(dropTemplates);

  it('(bg) egress open on a private repo is refused at the gate: no proxy, no microVM, no harness', async () => {
    w = await World.create('bg_open', { route: 'seat' });
    // The repo is private (the fake forge's default), so `open` must never run with it.
    expect((await w.forge.installation(w.repo)).private).toBe(true);
    const { key, runId } = await w.accepted();
    // The owner merges a lane with `egress: open` (and a local ceiling that allows it).
    await w.forge.pushAs(w.repo, 'main', {
      authorId: OWNER.id,
      message: 'open egress',
      files: {
        '.factory/factory.yaml': factoryYaml({ route: 'seat', sandbox: { egress: 'open' } }),
        '.factory/policies/local.yaml': policyYaml({ route: 'seat', sandboxCeilings: { egress: 'open' } }),
      },
    });
    await w.client.config({ refresh: true });
    const creates = w.sandbox.creates.length;
    const execs = w.sandbox.execs.length;
    await w.tick();
    const item = await w.item(key);
    expect(item.run).toMatchObject({ id: runId, state: 'failed', reason: 'preflight' });
    // `run.start_refused` (exported as the `gate.refused` guardrail span), codes only.
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([{ check: 'egress-open-private', rules: expect.arrayContaining(['repo-private']) }]);
    expect(w.sandbox.creates.length).toBe(creates);
    expect(w.sandbox.execs.length).toBe(execs);
    expect(await w.proxy.list()).toEqual([]);

    // Triage under the same lane is refused as well: nothing runs with private code and open egress.
    const second = await w.request('Another change');
    expect((await w.item(second)).item).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(w.sandbox.creates.length).toBe(creates);
  }, 120_000);

  it.skipIf(!CURL)(
    '(bg) package-mirrors: a read from the mirror works, a publish gets 403 and never arrives',
    async () => {
      const seen: { method: string; url: string; auth: string | undefined }[] = [];
      mirror = createServer((req, res) => {
        seen.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization });
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"name":"left-pad","versions":{}}');
      });
      await new Promise<void>((r) => mirror?.listen(0, '127.0.0.1', r));
      const port = (mirror.address() as { port: number }).port;
      dir = await mkdtemp(join(tmpdir(), 'asf-e2e-bg-'));
      const answersFile = join(dir, 'answers.jsonl');
      w = await World.create('bg_mirror', {
        route: 'seat',
        seatRunner: true,
        proxy: {
          resolve: async (h) => (h === MIRROR_HOST ? [MIRROR_IP] : []),
          dial: (address: string): Socket => connect({ host: '127.0.0.1', port: address === MIRROR_IP ? port : 9 }),
          upstreamTls: false,
        },
      });
      const curl = (args: string[]) => ({
        name: 'sh',
        arguments: { argv: [CURL as string, '-sS', '--max-time', '10', ...args] },
      });
      w.script('sandbox-tools', {}, undefined, undefined, {
        answersFile,
        calls: [
          // `npm install`: GET the package document, with a credential the proxy must drop.
          curl(['-H', 'Authorization: Bearer npm_sandbox_token', `http://${MIRROR_HOST}/left-pad`]),
          // `npm publish`: PUT the package.
          curl([
            '-o',
            '/dev/null',
            '-w',
            '%{http_code}',
            '-X',
            'PUT',
            '--data',
            '{}',
            `http://${MIRROR_HOST}/left-pad`,
          ]),
          { name: 'write', arguments: { path: 'FAKE_CLAUDE.md', content: 'installed left-pad\n' } },
        ],
      });
      const { key } = await w.accepted();
      await w.tick();
      const answers = (await readFile(answersFile, 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { value?: { stdout: string } });
      expect(answers[0]?.value?.stdout).toContain('"left-pad"');
      expect(answers[1]?.value?.stdout).toBe('403');
      // The mirror saw the read only, without the sandbox's credential (read-only, security 4).
      expect(seen).toEqual([{ method: 'GET', url: '/left-pad', auth: undefined }]);
      const run = (await w.item(key)).run;
      expect(run).toMatchObject({ state: 'waiting', egress: 'package-mirrors', deniedEgress: 1 });
      const denied = (await w.events()).filter((e) => e.event === 'egress.denied').map((e) => e.data);
      expect(denied).toEqual([expect.objectContaining({ host: MIRROR_HOST, port: 80, internal: false })]);
    },
    120_000,
  );
});
