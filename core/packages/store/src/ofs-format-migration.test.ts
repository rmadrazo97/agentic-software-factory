// plan-ofs WP6b (§7.1a, §11.2): migrations/20261214000000000_ofs_format.sql and the store methods over
// it. The migration is additive: an existing install's row keeps `format` and `applied_settings`
// NULL, which read as legacy with no settings, so its service starts on service.yaml and applies the
// legacy way, as before. Only `setAppliedOfs` writes them, with the commit, in one transaction; the
// legacy `setApplied` never does. The file checks need no database; the rest needs Postgres.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Store, StoreConflictError } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAppliedSettings, readFactoryFormat } from './format.js';
import { baseUrl, freshDatabase, type TestDb, withAdmin } from './testing/db.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261214000000000_ofs_format.sql';
const REPO = { owner: 'octo', name: 'factory-control' };

describe('plan-ofs WP6b: the ofs_format migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');

  it('sorts after every earlier migration, is forward only and only adds two nullable columns (no default, no row rewritten)', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // plan-ofs WP7a: later migrations (`emergency_pause`) sort after it.
    expect(files.filter((f) => f < '20261214').at(-1)).not.toBe(MIGRATION);
    expect(files.filter((f) => f <= MIGRATION).at(-1)).toBe(MIGRATION);
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    const sql = text.replace(/--[^\n]*/g, '').trim();
    expect(sql).not.toMatch(/\b(UPDATE|INSERT|DELETE|DROP|DEFAULT|NOT NULL)\b/i);
    expect(sql.match(/ALTER TABLE factory_state ADD COLUMN (\w+)/g)).toEqual([
      'ALTER TABLE factory_state ADD COLUMN format',
      'ALTER TABLE factory_state ADD COLUMN applied_settings',
    ]);
  });
});

describe.skipIf(!baseUrl)('plan-ofs WP6b: format and applied settings', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('ofs_format');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('a migrated legacy install: format and settings unset, read as legacy with no settings', async () => {
    expect(await s.getFactoryFormat()).toEqual({ format: 'legacy', appliedSettings: null });
    expect(await readFactoryFormat(db.url)).toBe('legacy');
    expect(await readAppliedSettings(db.url)).toBeNull();
  });

  it('the legacy setApplied leaves both unset (a legacy apply after the migration changes nothing)', async () => {
    await s.setApplied({ controlRepo: REPO, commit: 'a'.repeat(40), modelMap: { 'tier/x': 'm1' }, actor: 'service' });
    expect(await s.getFactoryFormat()).toEqual({ format: 'legacy', appliedSettings: null });
    const raw = await withAdmin(db.url, (c) => c.query('SELECT format, applied_settings FROM factory_state'));
    expect(raw.rows).toEqual([{ format: null, applied_settings: null }]);
  });

  it('setAppliedOfs records the commit, the format and the settings together; tiers stay write-once', async () => {
    const settings = { operations: { dailyRunCap: 5 }, ask: {} };
    const st = await s.setAppliedOfs({
      controlRepo: REPO,
      commit: 'b'.repeat(40),
      modelMap: { 'tier/x': 'm1' },
      appliedSettings: settings,
      actor: 'service',
    });
    expect(st.appliedCommit).toBe('b'.repeat(40));
    expect(await s.getFactoryFormat()).toEqual({ format: 'ofs', appliedSettings: settings });
    expect(await readFactoryFormat(db.url)).toBe('ofs');
    expect(await readAppliedSettings(db.url)).toEqual(settings);
    await expect(
      s.setAppliedOfs({
        controlRepo: REPO,
        commit: 'c'.repeat(40),
        modelMap: { 'tier/x': 'm2' },
        appliedSettings: {},
        actor: 'service',
      }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    // The refused write changed nothing.
    expect((await s.getFactoryState()).appliedCommit).toBe('b'.repeat(40));
    expect((await s.getFactoryFormat()).appliedSettings).toEqual(settings);
  });

  it('S13 in the store: after an OFS apply the legacy setApplied refuses and writes nothing', async () => {
    const before = await s.getFactoryState();
    await expect(
      s.setApplied({ controlRepo: REPO, commit: 'd'.repeat(40), modelMap: {}, actor: 'service' }),
    ).rejects.toMatchObject({ name: 'StoreConflictError', code: 'state' });
    expect(await s.getFactoryState()).toEqual(before);
    expect((await s.getFactoryFormat()).format).toBe('ofs');
  });

  it('the column refuses a format this release does not know', async () => {
    await expect(withAdmin(db.url, (c) => c.query("UPDATE factory_state SET format = 'v2'"))).rejects.toMatchObject({
      code: '23514',
    });
  });
});

describe.skipIf(!baseUrl)('plan-ofs WP6b: new code on a store that has not run ofs_format yet', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('ofs_format_old');
    await withAdmin(db.url, (c) =>
      c.query('ALTER TABLE factory_state DROP COLUMN format, DROP COLUMN applied_settings'),
    );
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('the legacy setApplied applies (and again, write-once tiers hold); the format reads legacy', async () => {
    const st = await s.setApplied({
      controlRepo: REPO,
      commit: 'a'.repeat(40),
      modelMap: { 'tier/x': 'm1' },
      actor: 'service',
    });
    expect(st.appliedCommit).toBe('a'.repeat(40));
    await s.setApplied({ controlRepo: REPO, commit: 'b'.repeat(40), modelMap: { 'tier/x': 'm1' }, actor: 'service' });
    expect((await s.getFactoryState()).appliedCommit).toBe('b'.repeat(40));
    expect(await s.getFactoryFormat()).toEqual({ format: 'legacy', appliedSettings: null });
    expect(await readFactoryFormat(db.url)).toBe('legacy');
    expect(await readAppliedSettings(db.url)).toBeNull();
  });
});
