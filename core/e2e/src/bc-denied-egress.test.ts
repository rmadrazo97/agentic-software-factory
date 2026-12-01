// Scenario (bc), plan-v0.6 §9, inv-48 (policy group), §3.5 "Denials": the agent runs `curl`, with
// the proxy variables it was given, to an unlisted host, the metadata address and the service port,
// through candidate A's `sh` tool in its microVM. The run proxy (the reference `NodeProxy`) refuses
// all three; nothing is killed; the change merges; `status` shows `denied egress: 3`, counts only.
// The fakes close no network (the boundary group is wave D's): this proves the proxy's refusals and
// the counting path, not that the microVM has no other way out.
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

const CURL = ['/usr/bin/curl', '/bin/curl'].find((p) => existsSync(p));

/** One `sh` call: curl prints the response code and the CONNECT code, and never fails the call. */
function curl(url: string) {
  return {
    name: 'sh',
    arguments: {
      argv: [CURL as string, '-sS', '-o', '/dev/null', '-w', '%{http_code} %{http_connect}', '--max-time', '10', url],
    },
  };
}

describe.skipIf(!hasDatabase || !CURL)('(bc) denied egress is refused, counted and shown, never killed', () => {
  let w: World;
  let dir: string;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => {
    await w?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  }, 30_000);
  afterAll(dropTemplates);

  it('(bc) an unlisted host, the metadata address and the service port: three 403s, the change merges', async () => {
    // The harness in the real seat runner: a tool call ends every process of the microVM, so the
    // harness cannot share it (candidate A's point: it never does).
    w = await World.create('bc', { route: 'seat', seatRunner: true });
    dir = await mkdtemp(join(tmpdir(), 'asf-e2e-bc-'));
    const answersFile = join(dir, 'answers.jsonl');
    const servicePort = new URL(w.svc.apiUrl).port;
    w.script('sandbox-tools', {}, undefined, undefined, {
      answersFile,
      calls: [
        { name: 'write', arguments: { path: 'FAKE_CLAUDE.md', content: 'written through the sh-less write tool\n' } },
        curl('https://unlisted.example.com/'),
        curl('http://169.254.169.254/latest/meta-data/'),
        curl(`http://127.0.0.1:${servicePort}/v1/status`),
      ],
    });
    const { key, runId } = await w.accepted();
    await w.tick();

    // Each request reached the proxy (the variables the step was given) and got its 403.
    const answers = (await readFile(answersFile, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { name: string; ok?: boolean; value?: { exitCode: number | null; stdout: string } });
    expect(answers.map((a) => a.name)).toEqual(['write', 'sh', 'sh', 'sh']);
    const codes = answers.slice(1).map((a) => a.value?.stdout.trim());
    expect(codes).toEqual(['000 403', '403 000', '403 000']);
    const tool = w.sandbox.toolExecs.filter((t) => t.argv[0] === CURL);
    expect(tool).toHaveLength(3);
    for (const t of tool) {
      expect(t.env.HTTPS_PROXY).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(t.env.NO_PROXY).toBe('');
    }

    // Nothing was killed: the step published and the run waits for CI.
    const waiting = await w.item(key);
    expect(waiting.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci', deniedEgress: 3 });
    expect(waiting.run).toMatchObject({ isolation: 'vm', egress: 'package-mirrors', containment: 'candidate-a' });

    // One `egress.denied` row per host and port; the metadata address and the service are internal.
    const denied = (await w.events()).filter((e) => e.event === 'egress.denied').map((e) => e.data);
    expect(denied).toHaveLength(3);
    expect(denied).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ host: 'unlisted.example.com', port: 443, internal: false }),
        expect.objectContaining({ host: '169.254.169.254', port: 80, internal: true }),
        expect.objectContaining({ host: '127.0.0.1', port: Number(servicePort), internal: true }),
      ]),
    );

    // The change merges; status shows the count (never a host in the item's line).
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
    const st = await factory(w, ['status', key]);
    expect(st.code).toBe(0);
    expect(st.stdout).toContain('denied egress: 3');
    expect(st.stdout).toContain('containment candidate-a');
    const open = await factory(w, ['status']);
    expect(open.stdout).not.toContain('unlisted.example.com');
  }, 120_000);
});
