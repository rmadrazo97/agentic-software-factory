// plan-ofs WP6a (§7.2): start reads `factory_state.format`, legacy when unset. The column comes with
// WP6b's migration; here the test adds it by hand to prove each value, and proves that its absence
// (every store today) reads as legacy with no error swallowed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFactoryFormat, StoreFormatError } from './format.js';
import { baseUrl, freshDatabase, type TestDb, urlFor, withAdmin } from './testing/db.js';

describe.skipIf(!baseUrl)('plan-ofs WP6a: readFactoryFormat', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await freshDatabase('format');
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('no format column (every store before WP6b) reads as legacy', async () => {
    // WP6b's migration adds the column; drop it here to read a store from before it.
    await withAdmin(db.url, (c) => c.query('ALTER TABLE factory_state DROP COLUMN format'));
    expect(await readFactoryFormat(db.url)).toBe('legacy');
  });

  it('NULL and legacy read as legacy; ofs as ofs; anything else is refused', async () => {
    // Without WP6b's check constraint, so an unknown value can be stored at all.
    await withAdmin(db.url, (c) => c.query('ALTER TABLE factory_state ADD COLUMN format text'));
    expect(await readFactoryFormat(db.url)).toBe('legacy');
    await withAdmin(db.url, (c) => c.query("UPDATE factory_state SET format = 'legacy'"));
    expect(await readFactoryFormat(db.url)).toBe('legacy');
    await withAdmin(db.url, (c) => c.query("UPDATE factory_state SET format = 'ofs'"));
    expect(await readFactoryFormat(db.url)).toBe('ofs');
    await withAdmin(db.url, (c) => c.query("UPDATE factory_state SET format = 'v2'"));
    await expect(readFactoryFormat(db.url)).rejects.toBeInstanceOf(StoreFormatError);
  });

  it('a database with no factory_state (not migrated) throws 42P01 (never read as legacy)', async () => {
    const name = `asf_wp6a_bare_${Date.now().toString(36)}`;
    await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
    try {
      await expect(readFactoryFormat(urlFor(name))).rejects.toMatchObject({ code: '42P01' });
    } finally {
      await withAdmin(urlFor('postgres'), (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    }
  });

  it('a database that cannot be reached throws (never read as legacy)', async () => {
    const url = new URL(db.url);
    url.pathname = '/asf_wp6a_no_such_database';
    await expect(readFactoryFormat(url.toString())).rejects.toThrow();
  });
});
