// v1.x CHT (wave 2 wiring): the Postgres `LinkStore` over `chat_links`. One link per chat account
// and one per person (`LinkConflict` names the column); a link goes with the person; bad keys read
// nothing and write nothing. Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- …`).
import { LinkConflict, type LinkStore } from '@asf/api';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, type PgStore } from './store.js';
import { baseUrl, type TestDb, templateDatabase, withAdmin } from './testing/db.js';

let template: Awaited<ReturnType<typeof templateDatabase>> | undefined;

describe.skipIf(!baseUrl)('chat link store: postgres only', () => {
  let db: TestDb;
  let store: PgStore;
  let links: LinkStore;

  beforeEach(async () => {
    template ??= await templateDatabase('cht');
    db = await template.clone();
    store = await openStore({ databaseUrl: db.url, poolMax: 4 });
    links = store.chatLinks;
  });
  afterEach(async () => {
    await store.close();
    await db.drop();
  });
  afterAll(async () => template?.drop());

  it('is empty on a fresh install; a link reads back by chat account and by person', async () => {
    expect(
      await withAdmin(db.url, async (c) => (await c.query('SELECT count(*)::int AS n FROM chat_links')).rows[0]?.n),
    ).toBe(0);
    const a = (await store.personId(1001)).id;
    await links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: a, linkedAt: new Date('2026-12-02T10:00:00Z') });
    expect(await links.get('T0TEAM01:U0AAA01')).toMatchObject({ chatUser: 'T0TEAM01:U0AAA01', person: a });
    expect((await links.byPerson(a))?.chatUser).toBe('T0TEAM01:U0AAA01');
    expect(await links.get('T0TEAM01:U0BBB02')).toBeNull();
  });

  it('one link per chat account and one per person (LinkConflict names the column)', async () => {
    const a = (await store.personId(1001)).id;
    const b = (await store.personId(1002)).id;
    await links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: a, linkedAt: new Date() });
    const again = await links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: b, linkedAt: new Date() }).catch((e) => e);
    expect(again).toBeInstanceOf(LinkConflict);
    expect((again as LinkConflict).column).toBe('chat_user');
    const twice = await links.insert({ chatUser: 'T0TEAM01:U0BBB02', person: a, linkedAt: new Date() }).catch((e) => e);
    expect(twice).toBeInstanceOf(LinkConflict);
    expect((twice as LinkConflict).column).toBe('person');
  });

  it('unlink deletes the row once; forgetting the person drops the link', async () => {
    const a = (await store.personId(1001)).id;
    await links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: a, linkedAt: new Date() });
    expect(await links.delete('T0TEAM01:U0AAA01')).toBe(true);
    expect(await links.delete('T0TEAM01:U0AAA01')).toBe(false);
    await links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: a, linkedAt: new Date() });
    await withAdmin(db.url, (c) => c.query('DELETE FROM person_ids WHERE opaque_id = $1', [a]));
    expect(await links.get('T0TEAM01:U0AAA01')).toBeNull();
  });

  it('malformed keys read nothing and write nothing', async () => {
    const a = (await store.personId(1001)).id;
    expect(await links.get('not-a-key' as never)).toBeNull();
    expect(await links.byPerson('forge:1001')).toBeNull();
    await expect(links.insert({ chatUser: 'x' as never, person: a, linkedAt: new Date() })).rejects.toThrow();
    await expect(
      links.insert({ chatUser: 'T0TEAM01:U0AAA01', person: '1001', linkedAt: new Date() }),
    ).rejects.toThrow();
    expect(await links.delete("T0TEAM01:U0AAA01' OR 1=1" as never)).toBe(false);
  });
});
