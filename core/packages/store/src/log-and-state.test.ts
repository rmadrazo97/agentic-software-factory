// The append-only run log through the store's own connections, the service role, factory state,
// text expiry, the CI check cache and the migration runner (plan §8, §13 inv-15, inv-16).
import type { LogEntryInput, Store } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serviceClientConfig } from './connection.js';
import { migrate } from './migrate.js';
import { openStore } from './store.js';
import { baseUrl, createItem, DAY, freshDatabase, SHA, type TestDb, withAdmin } from './testing/db.js';

const PAUSED: LogEntryInput = {
  event: 'factory.paused',
  data: { killLive: false },
  workItemId: null,
  runId: null,
  stepId: null,
  decision: 'ok',
  reason: null,
  actor: 'owner:7@slack',
};

describe.skipIf(!baseUrl)('run log and state', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('log');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  describe('appendLog', () => {
    it('stores a valid entry and reads it back, owner actor included', async () => {
      const id = await s.appendLog(PAUSED);
      const [row] = await s.listLog({ afterId: id - 1, limit: 1 });
      expect(row).toMatchObject({ ...PAUSED, id });
      expect(row?.at).toBeInstanceOf(Date);
    });

    it.each([
      ['an unknown data field (free text)', { ...PAUSED, data: { killLive: false, stderr: 'secret output' } }],
      ['a free-text actor', { ...PAUSED, actor: 'the owner' }],
      ['an unknown event', { ...PAUSED, event: 'harness.said' }],
      ['an unknown decision', { ...PAUSED, decision: 'maybe' }],
      ['a reason that is not a code of §8', { ...PAUSED, reason: 'because I said so' }],
    ])('refuses %s and writes nothing', async (_label, entry) => {
      const before = await s.listLog({});
      await expect(s.appendLog(entry as LogEntryInput)).rejects.toMatchObject({
        name: 'StoreInputError',
        code: 'log-entry',
      });
      expect(await s.listLog({})).toEqual(before);
    });

    it('never puts the refused value in the error message', async () => {
      const err = await s
        .appendLog({ ...PAUSED, data: { killLive: 'sk-ant-xyz' } } as unknown as LogEntryInput)
        .catch((e: Error) => e);
      expect(String((err as Error).message)).not.toContain('sk-ant');
    });

    it('pages forward with afterId and limit, ascending', async () => {
      const ids: number[] = [];
      for (let i = 0; i < 5; i++) ids.push(await s.appendLog(PAUSED));
      const page = await s.listLog({ afterId: ids[0], limit: 2 });
      expect(page.map((e) => e.id)).toEqual([ids[1], ids[2]]);
      expect((await s.listLog({ afterId: ids[4] })).map((e) => e.id)).toEqual([]);
    });

    it('stores owner actors in the api form, which the column CHECK accepts', async () => {
      const id = await s.appendLog({ ...PAUSED, actor: 'owner:42@cli' });
      const raw = await withAdmin(db.url, (c) => c.query('SELECT actor FROM run_log WHERE id = $1', [id]));
      expect(raw.rows[0]?.actor).toBe('owner:42@cli');
      expect((await s.listLog({ afterId: id - 1, limit: 1 }))[0]?.actor).toBe('owner:42@cli');
      const bad = await withAdmin(db.url, (c) =>
        c.query(`INSERT INTO run_log (event, actor) VALUES ('x', 'owner:octocat')`).catch((e: { code?: string }) => e),
      );
      expect(bad).toMatchObject({ code: '23514' });
    });
  });

  describe('append-only for the service role (§8 "INSERT and SELECT only")', () => {
    // v0.4 (§6) grants DELETE for retention: a row younger than 12 months is refused by the trigger.
    it.each([
      ['UPDATE', `UPDATE run_log SET event = 'forged'`, /permission denied for table run_log/],
      ['DELETE', 'DELETE FROM run_log', /run_log is append-only: DELETE refused/],
      ['TRUNCATE', 'TRUNCATE run_log', /permission denied for table run_log/],
    ])('denies %s on a store connection', async (_op, sql, message) => {
      await s.appendLog(PAUSED);
      const client = new pg.Client(serviceClientConfig(db.url));
      await client.connect();
      try {
        expect((await client.query('SELECT current_user AS u')).rows[0]?.u).toBe('asf_service');
        const err = await client.query(sql).catch((e: { code?: string; message: string }) => e);
        expect(err).toMatchObject({ code: '42501' });
        expect((err as Error).message).toMatch(message);
      } finally {
        await client.end();
      }
    });

    it('runs as asf_service even when the URL asks for other options', async () => {
      const url = new URL(db.url);
      url.searchParams.set('options', '-c role=postgres');
      const client = new pg.Client(serviceClientConfig(url.toString()));
      await client.connect();
      try {
        expect((await client.query('SELECT current_user AS u')).rows[0]?.u).toBe('asf_service');
      } finally {
        await client.end();
      }
    });

    it('refuses to open for a login that cannot take the service role (fails closed)', async () => {
      const login = `asf_wp1_nobody_${process.pid}`;
      await withAdmin(db.url, async (c) => {
        await c.query(`DROP ROLE IF EXISTS ${login}`);
        await c.query(`CREATE ROLE ${login} LOGIN`);
      });
      try {
        const url = new URL(db.url);
        url.username = login;
        await expect(openStore({ databaseUrl: url.toString() })).rejects.toThrow(/permission denied to set role/);
      } finally {
        await withAdmin(db.url, (c) => c.query(`DROP ROLE IF EXISTS ${login}`));
      }
    });
  });

  describe('factory state', () => {
    it('pauses with a code and resumes, logging both', async () => {
      const paused = await s.setPaused({ paused: true, reason: 'kill-all', killLive: true, actor: 'owner:7@cli' });
      expect(paused).toMatchObject({ paused: true, pauseReason: 'kill-all' });
      const resumed = await s.setPaused({ paused: false, reason: 'kill-all', killLive: false, actor: 'owner:7@cli' });
      expect(resumed).toMatchObject({ paused: false, pauseReason: null });
      const tail = (await s.listLog({})).slice(-2);
      expect(tail.map((e) => [e.event, e.data])).toEqual([
        ['factory.paused', { killLive: true }],
        ['factory.resumed', {}],
      ]);
      await expect(
        s.setPaused({ paused: true, reason: 'Owner went to lunch', killLive: false, actor: 'service' }),
      ).rejects.toMatchObject({ code: 'pause-reason' });
      expect((await s.getFactoryState()).paused).toBe(false);
    });

    it('records applied commits and keeps tier model IDs write-once', async () => {
      const repo = { owner: 'octo-owner', name: 'factory-control' };
      const first = await s.setApplied({
        controlRepo: repo,
        commit: SHA,
        modelMap: { 'tier/coding-mid': 'claude-sonnet-4-5' },
        actor: 'service',
      });
      expect(first).toMatchObject({ controlRepo: repo, appliedCommit: SHA });
      const second = await s.setApplied({
        controlRepo: repo,
        commit: 'b'.repeat(40),
        modelMap: { 'tier/coding-high': 'claude-opus-4-1' },
        actor: 'service',
      });
      expect(second.modelMap).toEqual({
        'tier/coding-mid': 'claude-sonnet-4-5',
        'tier/coding-high': 'claude-opus-4-1',
      });
      await expect(
        s.setApplied({
          controlRepo: repo,
          commit: 'c'.repeat(40),
          modelMap: { 'tier/coding-mid': 'other' },
          actor: 'service',
        }),
      ).rejects.toMatchObject({ name: 'StoreConflictError', code: 'version' });
      expect((await s.getFactoryState()).appliedCommit).toBe('b'.repeat(40));
    });

    it('records the last failed commit with a config.refused row', async () => {
      const rules = Array.from({ length: 25 }, (_, i) => `rule-${i}`);
      const st = await s.setLastFailed({ commit: 'd'.repeat(40), problems: 25, rules, actor: 'service' });
      expect(st.lastFailedCommit).toBe('d'.repeat(40));
      const last = (await s.listLog({})).at(-1);
      expect(last).toMatchObject({ event: 'config.refused', decision: 'refused' });
      expect(last?.data).toMatchObject({ problems: 25 });
    });
  });

  describe('text', () => {
    it('reads unexpired text only and deletes expired text', async () => {
      const live = await s.putText('report', 'all good', new Date(Date.now() + DAY));
      const old = await s.putText('review_text', 'old review', new Date(Date.now() - 1000));
      expect(await s.getText(live)).toBe('all good');
      expect(await s.getText(old)).toBeNull();
      expect(await s.deleteExpiredTexts(new Date())).toBeGreaterThanOrEqual(1);
      expect(await s.getText(live)).toBe('all good');
    });

    it("clears an item's request text reference when the text expires", async () => {
      const item = await createItem(s);
      await withAdmin(db.url, (c) =>
        c.query(`UPDATE run_text SET expires_at = now() - interval '1 second' WHERE id = $1`, [item.requestTextId]),
      );
      await s.deleteExpiredTexts(new Date());
      const after = await s.getWorkItem(item.id);
      expect(after?.requestTextId).toBeNull();
    });
  });

  describe('CI credential check cache', () => {
    it('stores, replaces and reads a result per tree SHA', async () => {
      const at = new Date('2026-11-30T10:00:00Z');
      const fail = {
        app: 'my-app',
        checkName: 'ci-credentials',
        treeSha: SHA,
        result: 'fail' as const,
        details: [{ file: '.github/workflows/ci.yml', line: 12, rule: 'secrets-in-pr', fix: 'remove it' }],
        at,
      };
      await s.putAppCheck(fail);
      expect(await s.getAppCheck('my-app', 'ci-credentials', SHA)).toEqual(fail);
      await s.putAppCheck({ ...fail, result: 'pass', details: [] });
      expect(await s.getAppCheck('my-app', 'ci-credentials', SHA)).toMatchObject({ result: 'pass', details: [] });
      expect(await s.getAppCheck('my-app', 'ci-credentials', 'e'.repeat(40))).toBeNull();
    });
  });

  describe('migrate and health', () => {
    it('is a no-op on a migrated database and ping answers', async () => {
      expect(await migrate({ databaseUrl: db.url })).toEqual([]);
      await expect(s.ping()).resolves.toBeUndefined();
    });
  });
});
