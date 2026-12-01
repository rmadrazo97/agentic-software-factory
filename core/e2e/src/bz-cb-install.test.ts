// v0.8 scenarios (bz) and (cb), plan-v0.8 3.1 and inv-82 to inv-84. (bz) A fresh install (one that
// dumps, `deploy.dump`): no lane but `session` starts until a restore check has passed
// (`install-incomplete`); `kill --app` stops that app's run; a page (here `patch.stale`) reaches both
// destinations, each a write-only webhook. (cb) A host session opens and closes through the hook's
// socket: two `operator.access` rows, one digest line, no login stored.
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { APP } from './support/repo.js';
import { World, waitFor } from './support/world.js';

const DUMP = {
  adapter: 's3',
  bucket: 'acme-factory-dumps',
  prefix: 'asf',
  region: 'eu-west-1',
  recipients: ['age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p'],
  at: '02:00',
} as const;
const PAGES = {
  ours: { url: 'https://pages.factory.example/acme' },
  client: { url: 'https://hooks.acme.example/factory' },
} as const;

/** A fetch that records each page and answers 200: the webhooks are write-only (nothing is read back). */
function recordingFetch(sent: { url: string; body: string }[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(input), body: String(init?.body ?? '') });
    return new Response(null, { status: 200 });
  }) as typeof fetch;
}

/** One line the session hook (`deploy/hook/asf-session-hook`) writes to the socket. */
async function hookLine(path: string, line: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const s = connect(path, () => s.end(line));
    s.on('close', () => resolve());
    s.on('error', reject);
  });
}

describe.skipIf(!hasDatabase)('(bz, cb) the install', () => {
  let w: World;
  let dir = '';
  afterEach(async () => {
    await w?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  afterAll(dropTemplates);

  it('(bz) runs wait for the restore check; kill --app stops the app; a page reaches both destinations', async () => {
    const sent: { url: string; body: string }[] = [];
    w = await World.create('bz', { tracker: true, deployExtra: { dump: DUMP, pages: PAGES } });
    await w.svc.stop();
    // The ops tick by hand: no socket, the recording fetch, a dump that is not due.
    await w.start({ freshPorts: true, options: { ops: { auto: false, access: false, fetch: recordingFetch(sent) } } });
    const now = w.clock.now();
    await w.store.setOpsState({
      lastDump: { at: now, name: 'asf-20261201T020000Z.dump.age', counts: { work_items: 0 } },
    });

    // inv-82: no restore check yet, so the accepted run waits `install-incomplete` (queued, not failed).
    const { key, runId } = await w.accepted('Add a --json flag to the export command');
    await w.tick();
    expect((await w.store.getRun(runId))?.state).toBe('queued');
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused');
    expect(refused.at(-1)?.data).toMatchObject({ check: 'install-incomplete' });
    expect((await w.healthz()).restoreCheckAgeHours).toBeNull();

    // The restore check passes (`factory-admin restore --check` records it): the run starts.
    await w.store.setOpsState({ restoreCheckedAt: w.clock.now() });
    await w.tick();
    expect((await w.item(key)).run?.prNumber).toBeTruthy();
    expect((await w.healthz()).restoreCheckAgeHours).toBe(0);

    // inv-83: the app level of the kill switch stops this app's run; its claims stay blocked.
    const killed = await w.client.kill({ app: APP });
    expect(killed).toBeTruthy();
    expect((await w.store.getRun(runId))?.state).toBe('cancelled');
    const kills = (await w.events()).filter((e) => e.event === 'kill_switch');
    expect(kills.at(-1)?.data).toMatchObject({ scope: 'app', app: APP });

    // A page: the offered release has not run for 20 days (`patch.stale`); both destinations get it.
    await w.store.setOpsState({
      lastOfferedRelease: '2026.11.1',
      offeredAt: new Date(now.getTime() - 20 * 86_400_000),
    });
    await w.svc.ops.tick();
    await w.svc.ops.tick();
    expect((await w.events()).some((e) => e.event === 'patch.stale')).toBe(true);
    expect(sent.map((p) => new URL(p.url).origin).sort()).toEqual(
      [new URL(PAGES.client.url).origin, new URL(PAGES.ours.url).origin].sort(),
    );
    const pageRows = (await w.events()).filter((e) => e.event === 'page.sent');
    expect(pageRows.map((e) => (e.data as { destination: string }).destination).sort()).toEqual(['client', 'ours']);
    expect(pageRows.every((e) => (e.data as { ok: boolean }).ok)).toBe(true);
    for (const p of sent) expect(p.body).not.toContain(key);
  }, 240_000);

  it('(cb) a host session opens and closes: two events, one digest line, no login', async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-e2e-access-'));
    const socket = join(dir, 'access.sock');
    w = await World.create('cb');
    await w.svc.stop();
    await w.start({
      freshPorts: true,
      options: { ops: { auto: true, accessSocketPath: socket, fetch: recordingFetch([]) } },
    });
    const at = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const opened = w.clock.now();
    await hookLine(socket, `asf-access v1 open ${at(opened)} asf-ops sshd 4242\n`);
    // 25 minutes later (the listener refuses a time skewed from its own clock).
    w.clock.advance(25 * 60_000);
    await hookLine(socket, `asf-access v1 close ${at(w.clock.now())} asf-ops sshd 4242\n`);
    const rows = await waitFor('two operator.access rows', async () => {
      const r = (await w.events()).filter((e) => e.event === 'operator.access');
      return r.length >= 2 ? r : null;
    });
    // Each connection is one row; the two may land in either order (the digest pairs them).
    expect(rows.map((r) => (r.data as { kind: string }).kind).sort()).toEqual(['close', 'open']);
    expect(rows.every((r) => r.actor === 'service')).toBe(true);
    const digest = await w.client.digest({});
    expect(digest.operatorSessions).toHaveLength(1);
    expect(digest.operatorSessions?.[0]).toMatchObject({ account: 'operator-write', minutes: 25 });
    expect(JSON.stringify(await w.events())).not.toContain('asf-ops');
    expect(JSON.stringify(digest)).not.toContain('asf-ops');
  }, 240_000);
});
