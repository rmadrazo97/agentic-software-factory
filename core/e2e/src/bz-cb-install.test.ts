// v0.8 scenarios (bz) and (cb), plan-v0.8 3.1 and inv-82 to inv-84. (bz) A fresh install (one that
// dumps, `deploy.dump`): no lane but `session` starts until a restore check has passed
// (`install-incomplete`); `kill --app` stops that app's run; a page (here `patch.stale`) reaches both
// destinations, each a write-only webhook. (cb) A host session opens and closes through the hook's
// socket: two `operator.access` rows, one digest line, no login stored.
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isoWeekOf, START_REFUSED_HOLD_MS } from '@asf/api';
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
/** The client's update bot (Renovate): a forge user of its own. */
const UPDATE_BOT_ID = 4900;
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
    w.clock.advance(START_REFUSED_HOLD_MS);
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

    // Decision 63: the update bot opens its pull request on the control repo (only factory-release.yaml
    // moves); the service reads it through the forge and records the offer, with the day it saw it.
    const offered = `sha256:${'ab'.repeat(32)}`;
    await w.forge.pushAs(w.repo, 'renovate/factory-image', {
      authorId: UPDATE_BOT_ID,
      files: { 'factory-release.yaml': `image: ghcr.io/our-org/factory:stable@${offered}\n` },
    });
    await w.forge.openPrAs(w.repo, {
      branch: 'renovate/factory-image',
      title: 'factory: update factory digest',
      authorId: UPDATE_BOT_ID,
    });
    await w.svc.ops.tick();
    const state = await w.store.getFactoryState();
    expect(state.lastOfferedRelease).toBe(offered);
    expect(Math.abs((state.offeredAt?.getTime() ?? 0) - w.clock.now().getTime())).toBeLessThan(60_000);
    expect((await w.healthz()).lastOfferedRelease).toEqual({ release: offered, offeredAgeDays: 0 });
    expect((await w.events()).some((e) => e.event === 'patch.stale')).toBe(false);

    // A page: 15 days on, the offered image is still not the one running (`patch.stale`); both
    // destinations get it.
    w.clock.advance(15 * 86_400_000);
    // (The nightly dump stays not due.)
    await w.store.setOpsState({
      lastDump: { at: w.clock.now(), name: 'asf-20261216T020000Z.dump.age', counts: { work_items: 0 } },
    });
    await w.svc.ops.tick();
    await w.svc.ops.tick();
    expect((await w.events()).some((e) => e.event === 'patch.stale')).toBe(true);
    expect((await w.store.getFactoryState()).offeredAt?.getTime()).toBe(state.offeredAt?.getTime());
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
    await hookLine(socket, `asf-access v1 open ${at(opened)} ubuntu sshd 4242\n`);
    // 25 minutes later (the listener refuses a time skewed from its own clock).
    w.clock.advance(25 * 60_000);
    await hookLine(socket, `asf-access v1 close ${at(w.clock.now())} ubuntu sshd 4242\n`);
    const rows = await waitFor('two operator.access rows', async () => {
      const r = (await w.events()).filter((e) => e.event === 'operator.access');
      return r.length >= 2 ? r : null;
    });
    // Each connection is one row; the two may land in either order (the digest pairs them).
    expect(rows.map((r) => (r.data as { kind: string }).kind).sort()).toEqual(['close', 'open']);
    expect(rows.every((r) => r.actor === 'service')).toBe(true);
    // The week the digest counts the session in. Postgres stamps the rows with real time, while
    // `digest({})` takes its week from the world clock, which this scenario moved 25 minutes on: in
    // the last 25 minutes of a Sunday (UTC) that is the next ISO week, which holds no session. So
    // the digest names the rows' own week.
    const [openRow] = (await w.store.listLog({ limit: 1000 })).filter((e) => e.event === 'operator.access');
    if (!openRow) throw new Error('no operator.access row');
    const digest = await w.client.digest({ week: isoWeekOf(openRow.at) });
    expect(digest.operatorSessions).toHaveLength(1);
    // Decision 62: the cloud's pass logs in as the image's own user (no OS user of ours): class `other`.
    expect(digest.operatorSessions?.[0]).toMatchObject({ account: 'other', minutes: 25 });
    expect(JSON.stringify(await w.events())).not.toContain('ubuntu');
    expect(JSON.stringify(digest)).not.toContain('ubuntu');
  }, 240_000);
});
