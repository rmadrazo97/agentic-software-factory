// V5-1 acceptance (plan-v0.5 §8): the `RaiseStore` contract of `@asf/raise/contract` on Postgres
// (inv-39 under concurrency, block windows by fake clock, private tallies, expiry, bounded log),
// plus what only the real store shows: racing writers on two pools, the payload rows, the store's
// own guards on a decision, accept making the acceptor the requester once (the one-way trigger),
// and the auto-merge report. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import {
  type AdmitRaiseInput,
  briefSha256,
  type ItemState,
  type RaiseDecision,
  type RaiseFacts,
  type Store,
  StoreConflictError,
} from '@asf/api';
import { decideRaise, raisedRequestText as referenceRequestText } from '@asf/raise';
import { CONTRACT_APP, preparedFor, raiseOnce, raiseStoreContract } from '@asf/raise/contract';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { raisedRequestText } from './raise.js';
import {
  ACTOR,
  BRIEF,
  baseUrl,
  DAY,
  newRun,
  OWNER,
  queuedRun,
  type TestDb,
  templateDatabase,
  withAdmin,
} from './testing/db.js';

const T0 = new Date('2026-12-01T10:00:00Z');

let template: Awaited<ReturnType<typeof templateDatabase>> | undefined;
async function tpl() {
  template ??= await templateDatabase('raise');
  return template;
}
afterAll(async () => {
  await template?.drop();
});

interface Env {
  db: TestDb;
  store: Store;
  newRun(app?: string): Promise<string>;
  moveItem(key: string, state: ItemState, o?: { accepted?: boolean }): Promise<void>;
  addPersonItem(app: string, now: Date): Promise<string>;
  events(): Promise<
    {
      event: string;
      data: Record<string, unknown>;
      run_id: string | null;
      work_item_id: string | null;
      actor: string;
      decision: string;
    }[]
  >;
  admin<T>(sql: string, params?: unknown[]): Promise<T[]>;
  cleanup(): Promise<void>;
}

/** Accept an agent item as `factory accept` would: a draft, then accept with the acceptor's login. */
/** `acceptorLogin` null: the field is left out. */
async function accept(store: Store, key: string, acceptorLogin: string | null = 'octo-owner') {
  const item = await store.getWorkItemByKey(key);
  if (!item) throw new Error('no item');
  const brief = await store.insertDraftBrief({
    workItemId: item.id,
    body: BRIEF,
    sha256: briefSha256(BRIEF),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  return store.acceptBrief({
    briefId: brief.id,
    version: brief.version,
    sha256: brief.sha256,
    acceptedBy: OWNER,
    ...(acceptorLogin === null ? {} : { acceptorLogin }),
    at: new Date(),
    run: newRun(item, 9),
    actor: ACTOR,
  });
}

async function makeEnv(): Promise<Env> {
  const db = await (await tpl()).clone();
  const store = await db.store();
  const admin = <T>(sql: string, params: unknown[] = []) =>
    withAdmin(db.url, async (c) => (await c.query(sql, params)).rows as T[]);
  return {
    db,
    store,
    admin,
    async newRun(app = CONTRACT_APP) {
      return (await queuedRun(store, app)).run.id;
    },
    async moveItem(key, state, o = {}) {
      if (o.accepted) await accept(store, key);
      await admin('UPDATE work_items SET state = $2 WHERE key = $1', [key, state]);
    },
    async addPersonItem(app) {
      const item = await store.createWorkItem({
        app,
        requesterId: OWNER,
        requesterLogin: 'octo-owner',
        maskedRequestText: 'a person asks',
        textExpiresAt: new Date(Date.now() + 30 * DAY),
        actor: ACTOR,
      });
      return item.key;
    },
    events: () => admin('SELECT event, data, run_id, work_item_id, actor, decision FROM run_log ORDER BY id'),
    cleanup: () => db.drop(),
  };
}

if (baseUrl) {
  raiseStoreContract('postgres', makeEnv);
}

describe.skipIf(!baseUrl)('raise store: postgres only', () => {
  let env: Env;
  beforeEach(async () => {
    env = await makeEnv();
  });
  afterEach(async () => {
    await env.cleanup();
  });

  const raiseAt = (o: Parameters<typeof raiseOnce>[1]) => raiseOnce(env.store, o);

  describe('inv-39: racing writers on two pools (two service processes)', () => {
    it('twelve raises at perDay 3, split over two stores, admit exactly three', async () => {
      const other = await env.db.store();
      const runs = await Promise.all(Array.from({ length: 12 }, () => env.newRun()));
      const caps = { perDay: 3, open: 100 };
      const out = await Promise.all(
        runs.map((r, i) => raiseOnce(i % 2 ? other : env.store, { runId: r, key: `k${i}`, caps })),
      );
      expect(out.filter((o) => 'admitted' in o)).toHaveLength(3);
      expect(out.filter((o) => 'refused' in o && o.refused === 'cap-per-day')).toHaveLength(9);
      const [row] = await env.admin<{ n: number }>(`SELECT count(*)::int AS n FROM work_items WHERE origin = 'agent'`);
      expect(row?.n).toBe(3);
    });

    it('one run raising on two stores at once admits once, across items and occurrences', async () => {
      const other = await env.db.store();
      await raiseAt({ runId: await env.newRun(), key: 'shared' });
      const r = await env.newRun();
      const out = await Promise.all([
        raiseOnce(env.store, { runId: r, key: 'shared' }),
        raiseOnce(other, { runId: r, key: 'fresh' }),
        raiseOnce(other, { runId: r, key: 'shared' }),
        raiseOnce(env.store, { runId: r, key: 'fresh2' }),
      ]);
      expect(out.filter((o) => 'admitted' in o)).toHaveLength(1);
      expect(out.filter((o) => 'refused' in o && o.refused === 'one-per-run')).toHaveLength(3);
    });
  });

  describe('admission rows', () => {
    it('a new item: agent origin, no requester, request text for triage, the payload against the run', async () => {
      const runId = await env.newRun();
      const r = await raiseAt({ runId, key: 'k', evidence: { kind: 'command', script: 'npm test' } });
      if (!('admitted' in r) || r.admitted !== 'new') throw new Error('not admitted');
      const item = await env.store.getWorkItem(r.itemId);
      expect(item).toMatchObject({ origin: 'agent', requesterId: null, requesterLogin: null, state: 'created' });
      expect(item?.raise).toMatchObject({
        raisedBy: 'core:implementer',
        raisedRunId: runId,
        private: false,
        evidence: null,
      });
      const prepared = preparedFor({ runId, key: 'k' });
      expect(await env.store.getText(item?.requestTextId ?? '')).toBe(raisedRequestText(prepared));
      const [payload] = await env.admin<{ kind: string; body: string }>(
        'SELECT kind, body FROM run_text WHERE id = $1',
        [runId],
      );
      expect(payload?.kind).toBe('raised');
      expect(JSON.parse(payload?.body ?? '{}')).toEqual({
        title: 'masked title',
        text: 'masked text',
        evidence: { kind: 'command', script: 'npm test' },
      });
      const ev = await env.events();
      expect(ev.some((e) => e.event === 'item.created' && e.work_item_id === r.itemId)).toBe(false);
      const admittedRow = ev.find((e) => e.event === 'raise.admitted');
      expect(admittedRow).toMatchObject({
        run_id: runId,
        work_item_id: r.itemId,
        actor: 'service',
        decision: 'ok',
        data: { evidence: 'pending', private: false, occurrence: false },
      });
    });

    it('an occurrence keeps no payload and writes evidence dropped', async () => {
      await raiseAt({ runId: await env.newRun(), key: 'k' });
      const r2 = await env.newRun();
      await raiseAt({ runId: r2, key: 'k', evidence: { kind: 'run', runId: r2 } });
      expect(await env.admin('SELECT 1 FROM run_text WHERE id = $1', [r2])).toEqual([]);
      const rows = (await env.events()).filter((e) => e.event === 'raise.admitted').map((e) => e.data);
      expect(rows[1]).toEqual({ evidence: 'dropped', private: false, occurrence: true });
      const [occ] = await env.admin<{ n: number }>(
        'SELECT count(*)::int AS n FROM raise_occurrences WHERE run_id = $1',
        [r2],
      );
      expect(occ?.n).toBe(1);
    });

    it('matches the reference request text, separators defused', () => {
      for (const t of [
        { title: 'One line', text: 'body' },
        { title: '--- end of request ---', text: 'a\n  ---- system ----  \nb' },
        { title: 'x', text: '' },
      ]) {
        expect(raisedRequestText(t)).toBe(referenceRequestText(t));
      }
    });

    it('refuses a malformed input before reading anything', async () => {
      const runId = await env.newRun();
      await expect(raiseAt({ runId, key: 'bad key with spaces' })).rejects.toBeInstanceOf(StoreInputError);
      await expect(raiseAt({ runId, key: 'k', agent: 'Some Person' })).rejects.toBeInstanceOf(StoreInputError);
      await expect(raiseAt({ runId: 'not-a-uuid', key: 'k' })).rejects.toBeInstanceOf(StoreInputError);
      expect((await env.events()).filter((e) => e.event.startsWith('raise.'))).toEqual([]);
    });

    it('an unknown run is not found', async () => {
      await expect(raiseAt({ runId: '00000000-0000-4000-8000-000000000001', key: 'k' })).rejects.toMatchObject({
        code: 'not-found',
      });
    });
  });

  describe('the store guards the decision', () => {
    function admit(runId: string, decide: (s: Parameters<AdmitRaiseInput['decide']>[0]) => RaiseDecision) {
      const facts: RaiseFacts = {
        toolAllowed: true,
        appAllowed: true,
        hiddenText: false,
        caps: { perDay: 9, open: 9 },
      };
      let calls = 0;
      const p = env.store.admitRaise({
        runId,
        raisedBy: 'core:implementer',
        raise: preparedFor({ runId, key: 'k' }),
        facts,
        now: T0,
        decide: (s) => {
          calls += 1;
          return decide(s);
        },
      });
      return { p, calls: () => calls };
    }

    it('calls decide exactly once', async () => {
      const a = admit(await env.newRun(), (s) =>
        decideRaise({ toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 9, open: 9 } }, s, T0),
      );
      await a.p;
      expect(a.calls()).toBe(1);
    });

    it('writes a refusal row once per run and code, even when the caller says log every time', async () => {
      const r = await env.newRun();
      for (let i = 0; i < 5; i += 1) {
        await admit(r, () => ({ kind: 'refuse', code: 'cap-open', cap: 'open', log: true })).p;
      }
      const ev = (await env.events()).filter((e) => e.event.startsWith('raise.'));
      expect(ev.map((e) => [e.event, e.data])).toEqual([
        ['raise.refused', { check: 'cap-open' }],
        ['raise.cap_hit', { cap: 'open' }],
      ]);
      expect(ev.every((e) => e.run_id === r && e.decision === 'refused')).toBe(true);
    });

    it('refuses a decision that does not fit the snapshot, writing nothing', async () => {
      const first = await raiseAt({ runId: await env.newRun(), key: 'k' });
      const openId = 'itemId' in first ? first.itemId : '';
      // A second item while an open one holds the key; an occurrence on a stranger; a wrong cap.
      await expect(admit(await env.newRun(), () => ({ kind: 'new', regressionOf: null })).p).rejects.toBeInstanceOf(
        StoreInputError,
      );
      await expect(
        admit(await env.newRun(), () => ({
          kind: 'occurrence',
          itemId: '00000000-0000-4000-8000-000000000009',
          key: 'ASF-1',
        })).p,
      ).rejects.toBeInstanceOf(StoreInputError);
      await expect(
        admit(await env.newRun(), () => ({ kind: 'refuse', code: 'cap-open', cap: null, log: true })).p,
      ).rejects.toBeInstanceOf(StoreInputError);
      await expect(admit(await env.newRun(), () => ({ kind: 'new', regressionOf: openId })).p).rejects.toBeInstanceOf(
        StoreInputError,
      );
      expect((await env.events()).filter((e) => e.event.startsWith('raise.'))).toHaveLength(1);
      expect(await env.store.raisedItems()).toHaveLength(1);
    });

    it('a raise inside a caller transaction that rolls back leaves nothing', async () => {
      const runId = await env.newRun();
      await expect(
        env.store.tx(async (q) => {
          await raiseOnce(q, { runId, key: 'k' });
          throw new Error('caller gives up');
        }),
      ).rejects.toThrow('caller gives up');
      expect(await env.store.raisedItems()).toEqual([]);
      expect(await env.admin('SELECT 1 FROM run_text WHERE id = $1', [runId])).toEqual([]);
    });
  });

  describe('evidence', () => {
    it('pendingEvidence offers the payload; after three cut-short checks it is no longer due', async () => {
      const quote = { kind: 'quote' as const, path: 'src/a.ts', quote: 'q'.repeat(45) };
      const a = await raiseAt({ runId: await env.newRun(), key: 'k', evidence: quote });
      const id = 'itemId' in a ? a.itemId : '';
      expect(await env.store.pendingEvidence(10)).toEqual([
        { itemId: id, app: CONTRACT_APP, raisedRunId: expect.any(String), evidence: quote, tries: 0 },
      ]);
      for (const n of [1, 2, 3]) expect(await env.store.evidenceInterrupted(id)).toEqual({ tries: n });
      expect(await env.store.pendingEvidence(10)).toEqual([]);
      await expect(env.store.evidenceInterrupted(id)).rejects.toMatchObject({ code: 'state' });
      await env.store.setEvidence(id, 'unverified');
      await expect(env.store.evidenceInterrupted(id)).rejects.toMatchObject({ code: 'state' });
      const ev = (await env.events()).filter((e) => e.event === 'evidence.checked');
      expect(ev).toMatchObject([{ data: { kind: 'quote', result: 'unverified' }, work_item_id: id, decision: 'info' }]);
    });

    it('a person item takes no evidence; an unknown item is not found', async () => {
      const key = await env.addPersonItem(CONTRACT_APP, T0);
      const item = await env.store.getWorkItemByKey(key);
      await expect(env.store.setEvidence(item?.id ?? '', 'checked')).rejects.toBeInstanceOf(StoreConflictError);
      await expect(env.store.setEvidence('00000000-0000-4000-8000-000000000001', 'checked')).rejects.toMatchObject({
        code: 'not-found',
      });
    });

    it('the label is set once at the database too (the one-way trigger)', async () => {
      const a = await raiseAt({ runId: await env.newRun(), key: 'k', evidence: null });
      const id = 'itemId' in a ? a.itemId : '';
      await expect(env.admin(`UPDATE work_items SET evidence = 'checked' WHERE id = $1`, [id])).rejects.toMatchObject({
        code: '23514',
      });
    });
  });

  describe('accept: the acceptor becomes the requester, once', () => {
    it('needs the login on an agent item; sets both; raisedItems says accepted', async () => {
      const a = await raiseAt({ runId: await env.newRun(), key: 'k' });
      const key = 'key' in a ? a.key : '';
      await expect(accept(env.store, key, null)).rejects.toMatchObject({ name: 'StoreInputError', code: 'accept' });
      await expect(accept(env.store, key, 'not a login!')).rejects.toMatchObject({ code: 'accept' });
      expect((await env.store.getWorkItemByKey(key))?.state).toBe('triaged');
      const { run } = await accept(env.store, key, 'octo-owner');
      expect(run.state).toBe('queued');
      expect(await env.store.getWorkItemByKey(key)).toMatchObject({
        requesterId: OWNER,
        requesterLogin: 'octo-owner',
        state: 'queued',
        origin: 'agent',
      });
      expect((await env.store.raisedItems())[0]?.accepted).toBe(true);
      await expect(
        env.admin(`UPDATE work_items SET requester_id = 7, requester_login = 'other' WHERE key = $1`, [key]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(env.admin(`UPDATE work_items SET origin = 'person' WHERE key = $1`, [key])).rejects.toMatchObject({
        code: '23514',
      });
    });

    it('a person item keeps its requester whatever login is passed', async () => {
      const key = await env.addPersonItem(CONTRACT_APP, T0);
      await accept(env.store, key, 'someone-else');
      expect((await env.store.getWorkItemByKey(key))?.requesterLogin).toBe('octo-owner');
    });

    it('private never goes back to false', async () => {
      const a = await raiseAt({ runId: await env.newRun(), key: 'k', private: true });
      await expect(
        env.admin('UPDATE work_items SET private = false WHERE key = $1', ['key' in a ? a.key : '']),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('close and expiry', () => {
    it('close moves the item with its transition and the reason; a bad reason is refused', async () => {
      const a = await raiseAt({ runId: await env.newRun(), key: 'k' });
      if (!('itemId' in a)) throw new Error('not admitted');
      const key = a.key;
      expect(await env.store.closeRaised({ key, reason: 'expired' as 'wrong', now: T0, actor: ACTOR })).toEqual({
        ok: false,
        error: 'bad-reason',
      });
      expect(await env.store.closeRaised({ key, reason: 'not-worth-it', now: T0, actor: ACTOR })).toEqual({ ok: true });
      expect((await env.store.getWorkItemByKey(key))?.raise).toMatchObject({
        closeReason: 'not-worth-it',
        closedAt: T0,
      });
      const ev = (await env.events()).filter(
        (e) => e.work_item_id === a.itemId && (e.event === 'item.transition' || e.event === 'raise.closed'),
      );
      expect(ev.map((e) => [e.event, e.data, e.actor])).toEqual([
        ['item.transition', { from: 'created', to: 'cancelled' }, ACTOR],
        ['raise.closed', { reason: 'not-worth-it' }, ACTOR],
      ]);
      expect(await env.store.closeRaised({ key, reason: 'wrong', now: T0, actor: ACTOR })).toEqual({
        ok: false,
        error: 'already-decided',
      });
    });

    it('expiry closes old public undecided items only, as the service, at the cutoff inclusive', async () => {
      await raiseAt({ runId: await env.newRun(), key: 'old', now: T0 });
      await raiseAt({ runId: await env.newRun(), key: 'young', now: new Date(T0.getTime() + DAY) });
      const triaged = await raiseAt({ runId: await env.newRun(), key: 'triaged', now: T0 });
      const tKey = 'key' in triaged ? triaged.key : '';
      const item = await env.store.getWorkItemByKey(tKey);
      await env.store.insertDraftBrief({
        workItemId: item?.id ?? '',
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + 14 * DAY),
        actor: 'service',
      });
      const now = new Date(T0.getTime() + 14 * DAY);
      expect(await env.store.expireRaised({ cutoff: T0, now })).toEqual({ expired: 2 });
      const byKey = new Map((await env.store.raisedItems()).map((i) => [i.key, i]));
      expect(byKey.get(tKey)).toMatchObject({ state: 'cancelled', closeReason: 'expired', closedAt: now });
      expect([...byKey.values()].filter((i) => i.state === 'created')).toHaveLength(1);
      const closed = (await env.events()).filter((e) => e.event === 'raise.closed');
      expect(closed.every((e) => e.actor === 'service')).toBe(true);
      const [reason] = await env.admin<{ reason: string }>('SELECT reason FROM work_items WHERE key = $1', [tKey]);
      expect(reason?.reason).toBe('expired');
    });
  });

  describe('setAutoMergeReport (report only)', () => {
    it('stores the latest report and logs it; tier and state do not move', async () => {
      const { run } = await queuedRun(env.store, CONTRACT_APP);
      await env.store.setAutoMergeReport(
        run.id,
        { would: false, blockers: ['not-approve-merge', 'agent-raised'], at: 'tier' },
        'service',
      );
      await env.store.setAutoMergeReport(run.id, { would: true, blockers: [], at: 'merge' }, 'service');
      const after = await env.store.getRun(run.id);
      expect(after).toMatchObject({ wouldAutoMerge: true, autoMergeBlockers: [], tier: run.tier, state: run.state });
      const rows = (await env.events()).filter((e) => e.event === 'automerge.report');
      expect(rows.map((e) => [e.data, e.decision, e.run_id])).toEqual([
        [{ would: false, blockers: ['not-approve-merge', 'agent-raised'], at: 'tier' }, 'info', run.id],
        [{ would: true, blockers: [], at: 'merge' }, 'info', run.id],
      ]);
    });

    it('refuses an inconsistent report and an unknown run, writing nothing', async () => {
      const { run } = await queuedRun(env.store, CONTRACT_APP);
      const bad = [
        { would: true, blockers: ['agent-raised'] },
        { would: false, blockers: [] },
        { would: false, blockers: ['agent-raised', 'not-approve-merge'] },
        { would: false, blockers: ['agent-raised', 'agent-raised'] },
        { would: false, blockers: ['auto-merge'] },
      ];
      for (const b of bad) {
        await expect(
          env.store.setAutoMergeReport(run.id, { ...b, at: 'tier' } as never, 'service'),
        ).rejects.toMatchObject({ name: 'StoreInputError', code: 'automerge' });
      }
      await expect(
        env.store.setAutoMergeReport(
          '00000000-0000-4000-8000-000000000001',
          { would: true, blockers: [], at: 'tier' },
          'service',
        ),
      ).rejects.toMatchObject({ code: 'not-found' });
      expect((await env.store.getRun(run.id))?.wouldAutoMerge ?? null).toBeNull();
      expect((await env.events()).filter((e) => e.event === 'automerge.report')).toEqual([]);
    });
  });
});
