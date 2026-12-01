// Test support: one database per test file in the shared dev-pg cluster (DATABASE_URL).
import { randomBytes } from 'node:crypto';
import { type Actor, briefSha256, type DraftBrief, type NewRun, type Run, type Store, type WorkItem } from '@asf/api';
import pg from 'pg';
import { migrate } from '../migrate.js';
import { openStore } from '../store.js';

export const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

export function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

export async function withAdmin<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface TestDb {
  /** Admin (owner) URL of this file's database. */
  url: string;
  /** Opens a store on it; closed by `drop`. */
  store(): Promise<Store>;
  drop(): Promise<void>;
}

/** Creates and migrates a fresh database for one test file. */
export async function freshDatabase(tag: string): Promise<TestDb> {
  const name = `asf_wp1_${tag}_${randomBytes(5).toString('hex')}`;
  await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
  const url = urlFor(name);
  await migrate({ databaseUrl: url });
  const stores: Store[] = [];
  return {
    url,
    async store() {
      const s = await openStore({ databaseUrl: url, poolMax: 8 });
      stores.push(s);
      return s;
    },
    async drop() {
      for (const s of stores) await s.close().catch(() => undefined);
      await withAdmin(urlFor('postgres'), (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    },
  };
}

/**
 * A migrated template database: each `clone()` is a fresh database copied from it (much faster
 * than migrating again), for suites whose every test needs an empty store.
 */
export async function templateDatabase(tag: string): Promise<{ clone(): Promise<TestDb>; drop(): Promise<void> }> {
  const template = `asf_wp1_${tag}_tpl_${randomBytes(5).toString('hex')}`;
  await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${template}`));
  await migrate({ databaseUrl: urlFor(template) });
  let n = 0;
  return {
    async clone() {
      n += 1;
      const name = `${template.replace('_tpl_', '_')}_${n}`;
      await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name} TEMPLATE ${template}`));
      const url = urlFor(name);
      const stores: Store[] = [];
      return {
        url,
        async store() {
          const st = await openStore({ databaseUrl: url, poolMax: 12 });
          stores.push(st);
          return st;
        },
        async drop() {
          for (const st of stores) await st.close().catch(() => undefined);
          await withAdmin(urlFor('postgres'), (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
        },
      };
    },
    async drop() {
      await withAdmin(urlFor('postgres'), (c) => c.query(`DROP DATABASE IF EXISTS ${template} WITH (FORCE)`));
    },
  };
}

export const OWNER = 4242;
export const ACTOR: Actor = `owner:${OWNER}@cli`;
export const SHA = 'a'.repeat(40);
export const DAY = 24 * 60 * 60 * 1000;

export const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a health endpoint',
  intent: 'Expose GET /health returning ok.',
  acceptance: ['GET /health returns 200'],
  questions: [],
};

export function newRun(item: WorkItem, n = 1): Omit<NewRun, 'briefId' | 'trigger'> {
  return {
    workItemId: item.id,
    app: item.app,
    lane: 'development',
    agent: 'core:implementer',
    route: 'seat',
    spendNote: 'seat, uncounted',
    isolationDelivered: 'poc-vm',
    egressDelivered: 'open',
    harnessType: 'claude-code',
    harnessVersion: '2.1.3',
    modelTier: 'tier/coding-mid',
    modelId: 'claude-sonnet-4-5',
    factoryCommit: SHA,
    appCommit: SHA,
    branch: `factory/${item.key}-r${n}`,
    startClass: 'person-accepted',
  };
}

let doorItems = 0;

/**
 * v0.8 (inv-70): a door's item, as `request` records it after the tracker made it: key, tracker
 * ID, app and requester, no text. Keys are `GH-<n>`, unique in this process.
 */
export async function createItem(
  store: Pick<Store, 'putItemRef' | 'personId' | 'getWorkItem'>,
  app = 'my-app',
): Promise<WorkItem> {
  doorItems += 1;
  const n = doorItems;
  const requester = (await store.personId(OWNER)).id;
  const { ref } = await store.putItemRef({
    key: `GH-${n}`,
    trackerId: `issue-${n}`,
    app,
    gated: false,
    eventKind: null,
    requester,
    requesterId: OWNER,
    actor: ACTOR,
  });
  const item = await store.getWorkItem(ref.workItemId);
  if (!item) throw new Error('createItem: the item was not stored');
  return item;
}

/**
 * A Ring 0 item (v0.7's `ASF-n`, no tracker ID, no text), written as the owner role: no store
 * method creates one any more (inv-70), but such rows stay until the export maps them.
 */
export async function createLegacyItem(
  db: Pick<TestDb, 'url'>,
  store: Pick<Store, 'getWorkItem'>,
  app = 'my-app',
): Promise<WorkItem> {
  const rows = await withAdmin(db.url, (c) =>
    c.query<{ id: string }>(
      `INSERT INTO work_items (app, requester_id, requester)
       VALUES ($1, $2, (SELECT opaque_id FROM person_ids WHERE forge_id = $2)) RETURNING id`,
      [app, OWNER],
    ),
  );
  const item = await store.getWorkItem(String(rows.rows[0]?.id));
  if (!item) throw new Error('createLegacyItem: the item was not stored');
  return item;
}

/** An item through triage and accept: a queued run. */
export async function queuedRun(store: Store, app = 'my-app'): Promise<{ item: WorkItem; run: Run }> {
  const item = await createItem(store, app);
  const brief = await store.insertDraftBrief({
    workItemId: item.id,
    body: BRIEF,
    sha256: briefSha256(BRIEF),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const { run } = await store.acceptBrief({
    briefId: brief.id,
    version: brief.version,
    sha256: brief.sha256,
    acceptedBy: OWNER,
    at: new Date(),
    run: newRun(item),
    actor: ACTOR,
  });
  return { item, run };
}
