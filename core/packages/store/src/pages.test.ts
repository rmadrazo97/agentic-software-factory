// VS-2 (plan-v0.8-security §5; inv-91): the Postgres `PagedKeys`. A suspected attack is paged once
// per item: the first claim of a key wins, every later or concurrent one loses, across stores and
// reopens; the service role can insert and read, never update or delete, so a key is paged once
// ever; a key that is not a work item key is refused before any write. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { openStore, type PgStore } from './store.js';
import { baseUrl, freshDatabase, type TestDb, withAdmin } from './testing/db.js';

describe.skipIf(!baseUrl)('PagedKeys on Postgres (alert_pages)', () => {
  let db: TestDb;
  const stores: PgStore[] = [];
  const open = async (): Promise<PgStore> => {
    const s = await openStore({ databaseUrl: db.url, poolMax: 12 });
    stores.push(s);
    return s;
  };
  const rows = () =>
    withAdmin(
      db.url,
      async (c) => (await c.query<{ item_key: string }>('SELECT item_key FROM alert_pages ORDER BY 1')).rows,
    );

  beforeAll(async () => {
    db = await freshDatabase('pages');
  });
  afterAll(async () => {
    for (const s of stores) await s.close().catch(() => undefined);
    await db?.drop();
  });

  it('the first claim of a key pages; every later one does not, from any store', async () => {
    const a = await open();
    const b = await open();
    expect(await a.pagedKeys.claim('ASF-1')).toBe(true);
    expect(await a.pagedKeys.claim('ASF-1')).toBe(false);
    expect(await b.pagedKeys.claim('ASF-1')).toBe(false);
    expect(await b.pagedKeys.claim('ASF-2')).toBe(true);
    expect((await rows()).map((r) => r.item_key)).toEqual(['ASF-1', 'ASF-2']);
  });

  it('exactly one of many concurrent claims wins', async () => {
    const [a, b] = [await open(), await open()];
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? a : b).pagedKeys.claim('SHOP-7')),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('holds across a reopen: a key paged once is never paged again', async () => {
    const first = await open();
    expect(await first.pagedKeys.claim('OPS-12')).toBe(true);
    await first.close();
    stores.splice(stores.indexOf(first), 1);
    expect(await (await open()).pagedKeys.claim('OPS-12')).toBe(false);
  });

  it.each(['', 'asf-1', 'ASF-0', 'ASF-1; DROP TABLE alert_pages', 'log:shop#login', 'ASF-1\n'])(
    'refuses %j before any write',
    async (key) => {
      const s = await open();
      const before = await rows();
      await expect(s.pagedKeys.claim(key)).rejects.toBeInstanceOf(StoreInputError);
      expect(await rows()).toEqual(before);
    },
  );

  it('the service role may insert and read, never update or delete a paged key', async () => {
    await withAdmin(db.url, async (c) => {
      await c.query('SET ROLE asf_service');
      await expect(c.query("DELETE FROM alert_pages WHERE item_key = 'ASF-1'")).rejects.toThrow(/permission denied/);
      await expect(c.query("UPDATE alert_pages SET item_key = 'ASF-9' WHERE item_key = 'ASF-1'")).rejects.toThrow(
        /permission denied/,
      );
      await expect(c.query('TRUNCATE alert_pages')).rejects.toThrow(/permission denied/);
    });
    expect((await rows()).map((r) => r.item_key)).toContain('ASF-1');
  });
});
